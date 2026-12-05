/**
 * tieba-tool.js —— 给 fish 注册一个工具：她自己能去翻贴吧
 *
 * ## 为什么要有这个工具
 *
 * 照 fish 自己刷 B 站的设计（`lib/scheduler.js` 的 `quietBrowse`）：
 *
 *   后台安静刷 → 只取数、只记账 → **不叫醒、不塞正文** →
 *   下次醒来只带**一行便条** → 想看细节**她自己调 `bili_look`**
 *
 * 贴吧照搬这套。所以她有两个动作：
 *   ① 被你叫住时，桥递一条给她（`tieba-materials.js` 管的）
 *   ② 她自己想去翻时，调 `tieba_look`（这个文件管的）
 *
 * 没有 ② 的话，后台刷到的内容她永远不知道；有了 ②，
 * 她能自己决定「我想去看看贴吧在聊什么」。
 *
 * ## 她看到什么
 *
 * 工具返回的是**帖子列表**（标题 + 回复数 + 链接），不是大段正文。
 * 要读正文她再调一次（`what=thread` + `tid`）。
 * —— 跟 `bili_look` 一样：先给清单，再让她挑。
 *
 * ## 为什么工具在桥这边注册
 *
 * fish 的工具面是**故意收窄**的（19 件自己的 + 用户额外放行），
 * 插件想加工具得走 `config.tools.allow`。
 * 但这个工具本质是「桥的能力」——桥已经有 MCP 客户端了，
 * 由桥注册最自然：**她拿到工具 → 桥去读贴吧 → 结果递回她**。
 *
 * ⚠ 工具名要一字不差：fish 的 `restrict()` 拿 `restrictableNames` 校验，
 *   名字不认识会被**静默剔除**（不报错，但她永远用不到）。
 *   所以注册完还得进 `config.tools.allow`（桥的「能力扩展」页能一键放行）。
 *
 * @module modules/tieba-tool
 */

import { buildMaterial, renderMaterial, normalizeMcpResult } from './tieba-materials.js'
import { templatesOf, renderWithTemplates, fill } from './templates.js'

/**
 * 工具名。
 *
 * ⚠ 必须一字不差：fish 的 `restrict()` 拿 `restrictableNames` 校验，
 *   名字不认识会被**静默剔除**（不报错，但她永远用不到）。
 *   放行走「能力扩展」页，一键写进 `tools.allow`。
 */
export const TOOL_NAME = 'tieba_look'

/**
 * 把简写参数表翻成标准 JSON Schema。
 *
 * ⚠ 必须给**标准 JSON Schema**（`{type:'object', properties:{...}}`）：
 *   简写 DSL 直接发给 provider 会被拒
 *   （`schema must be a JSON Schema of 'type: object', got 'type: null'`）。
 *   fish 的 `lib/toolschema.js` 就是干这个的；这里自己实现一份，
 *   避免 import 别的插件的内部模块。
 *
 * @param {Record<string, any>} dsl
 * @returns {object}
 */
export function toJsonSchema(dsl) {
  if (dsl && typeof dsl === 'object' && dsl.type === 'object' && dsl.properties) return dsl
  const properties = {}
  const required = []
  for (const [name, spec] of Object.entries(dsl ?? {})) {
    const s = (spec && typeof spec === 'object') ? spec : { type: 'string' }
    const out = { ...s }
    delete out.required
    if (s.items) out.items = s.items
    if (s.properties) {
      out.properties = {}
      for (const [pk, pv] of Object.entries(s.properties ?? {})) {
        const p = (pv && typeof pv === 'object') ? pv : { type: 'string' }
        const po = { ...p }
        delete po.required
        out.properties[pk] = po
      }
    }
    if (!out.type) out.type = 'string'
    properties[name] = out
    if (s.required === true) required.push(name)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

/**
 * 注册 `tieba_look`。
 *
 * @param {any} ctx 宿主 ctx
 * @param {{ getConfig: () => any, log?: any, getModule?: () => any, tools?: any }} deps
 *   `tools` 是宿主的 tools 服务（`ctx.reflect.get('tools')` 拿的）。
 *   ⚠ 不能直接用 `ctx.tools` —— Cordis 要求在 inject 里声明才能取，
 *   否则抛 `cannot get property "tools" without inject`。
 *   `getModule` 是延迟取模块实例的 getter（注册那一刻模块可能还没建）。
 * @returns {(() => void) | null} 注销函数
 */
export function registerTiebaLook(ctx, deps = {}) {
  const { getConfig, log } = deps
  const tools = deps.tools ?? ctx?.reflect?.get?.('tools')
  if (!tools || typeof tools.register !== 'function') return null

  const tool = {
    name: TOOL_NAME,
    description:
      '去看一眼贴吧：某个吧现在在聊什么、搜一个词、看某一条帖子下面的原话。' +
      '也可以看看今天后台刷到了什么。' +
      '只读，不会留下痕迹，也不会替你回帖。' +
      '给的是帖子标题、回复数、链接，和帖子下面高赞回复的原话——不是整页正文。' +
      '不用它也可以。',
    parameters: toJsonSchema({
      what: {
        type: 'string',
        required: true,
        enum: ['home', 'search', 'thread', 'picked'],
        description:
          'home=你在刷的那几个吧现在在聊什么；search=搜一个词（要带 keyword）；' +
          'thread=读某一条帖子下面的原话（要带 tid）；' +
          'picked=今天后台刷到、还没递给你看的有哪些。',
      },
      keyword: { type: 'string', required: false, description: 'what=search 时搜什么。' },
      tid: { type: 'string', required: false, description: 'what=thread 时读哪一条帖子（帖子 id）。' },
      bar: { type: 'string', required: false, description: 'home 时看哪个吧；不填就看第一个。' },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string', description: '看到的素材' },
          note: { type: 'string' },
        },
        required: ['ok', 'text', 'note'],
      },
      render: (_args, out) => [
        { type: 'text', text: out.ok ? out.text : `这次没看到什么：${out.note}` },
      ],
    },
    async execute(args) {
      const cfg = getConfig()
      const tpls = templatesOf(cfg)
      const mod = deps.getModule ? deps.getModule() : deps.module
      /** 递给她的话里的来源名（中文更像人话；契约里的 source 仍是 'tieba'） */
      const label = cfg?.tieba?.sourceLabel || '贴吧'

      const fail = (note) => ({ ok: false, text: '', note })

      if (!cfg?.tieba?.enabled) return fail('贴吧那边没开。')
      if (!mod) return fail('贴吧模块不在。')
      if (!mod.availability()) return fail(mod.diag.reason || '刷贴吧插件不在。')

      const what = String(args?.what ?? 'home')
      try {
        const client = await mod.client_()

        if (what === 'picked') {
          // 今天后台刷到、还没递给她看的
          const picks = mod.pickedToday()
          if (!picks.length) {
            return { ok: false, text: '', note: '今天还没刷到什么东西。' }
          }
          const lines = picks.map((p) => `· ${p.title}（${p.replyCount ?? '?'} 回复）\n  ${p.key}`)
          return { ok: true, text: lines.join('\n'), note: '' }
        }

        if (what === 'thread') {
          const tid = String(args?.tid ?? '').trim()
          if (!tid) return fail('要一个帖子 id。')
          const th = await client.call('tieba_thread', { tid }, normalizeMcpResult)
          const m = buildMaterial({ ...th, tid: th?.tid ?? tid })
          if (!m) return fail('这个帖子下面没有读到回复。')
          return { ok: true, text: renderWithTemplates(m, tpls, { source: label, bars: cfg.tieba.bars }), note: '' }
        }

        if (what === 'search') {
          const kw = String(args?.keyword ?? '').trim()
          if (!kw) return fail('要一个词。')
          const r = await client.call('tieba_list', { kw, pages: 1 }, normalizeMcpResult)
          const threads = Array.isArray(r?.threads) ? r.threads : []
          if (!threads.length) return fail(`「${kw}」没搜到帖子。`)
          return { ok: true, text: renderThreadList(threads), note: '' }
        }

        // home
        const bars = Array.isArray(cfg.tieba.bars) ? cfg.tieba.bars : []
        if (!bars.length) return fail('没配要看的吧。')
        const bar = String(args?.bar ?? '').trim() || bars[0]
        const r = await client.call('tieba_list', { kw: bar, pages: 1 }, normalizeMcpResult)
        const threads = Array.isArray(r?.threads) ? r.threads : []
        if (!threads.length) return fail(`「${bar}」没读到帖子。`)
        const head = fill(tpls.toolIntro ?? '', { source: label })
        return { ok: true, text: [head, renderThreadList(threads)].filter(Boolean).join('\n'), note: '' }
      } catch (err) {
        const msg = String(err?.message ?? err)
        log?.warn?.(`tieba_look 出错：${msg}`)
        return { ok: false, text: '', note: msg }
      }
    },
  }

  return tools.register(tool)
}

/**
 * 帖子清单的排版（跟 bili_look 一样：先给清单，让她挑）。
 *
 * @param {any[]} threads
 * @returns {string}
 */
export function renderThreadList(threads) {
  return threads
    .map((t) => {
      const title = String(t?.title ?? '').trim()
      const id = String(t?.id ?? '').trim()
      const reply = t?.reply ? `（${t.reply} 回复）` : ''
      return `· ${title}${reply}\n  https://tieba.baidu.com/p/${id}`
    })
    .join('\n')
}
