/**
 * tieba-materials.js —— 把贴吧读到的内容，按 fish 的「素材契约」送给她
 *
 * ## 这个模块是什么
 *
 * 让大肥鱼在 QQ 里跟你说话时，**顺带读到你在贴吧刷到的东西**——
 * 不是把贴吧语料灌进人设（那是改写她），而是像她的身份文档里
 * 「你读到的一句话」那样：她读到一句话，**由她自己决定认不认**。
 *
 * ## 为什么不直接改人设
 *
 * 人设（`~/.dsh-fish/home/她的身份.md`）是她的**时间线**：
 * 她自己一天天写下来的东西、她「你还不会」的那些、她已经站住过的判断。
 * 往里塞贴吧语料，等于让外部语感覆盖掉她的成长记录 —— 这不是学习，是替换。
 *
 * 素材是另一回事：一条带出处、带原话、可核对的话，进她的上下文，
 * 她读到了、可以不同意、可以只挂在那句话的具体地方上说点什么。
 * 认不认是她的事。
 *
 * ## 契约（fish 的 `docs/素材契约.md`）
 *
 * ```json
 * {
 *   "dshFishMaterial": 1,
 *   "source": "tieba",
 *   "key": "https://tieba.baidu.com/p/123456",
 *   "at": "2026-12-05",
 *   "title": "帖子标题",
 *   "kind": "opinion",
 *   "facts": [{ "label": "回复数", "value": "178" }],
 *   "quotes": [{ "text": "原话不改一个字", "kind": "reply", "by": "楼主人", "like": 312 }]
 * }
 * ```
 *
 * 关键规则（照抄契约）：
 *   - `kind` 只能是 `fact` / `opinion` / `fiction`；**贴吧是 `opinion`**——
 *     论坛帖子是别人的话，不是可核对的事实。
 *   - 原话**一个字都不改**，只裁首尾空白。
 *   - `key` 必填（去重、回看都靠它）→ 用帖子 URL。
 *   - `facts` / `quotes` 至少要有一个，否则算空素材。
 *
 * ## 数据从哪来
 *
 * 走刷贴吧插件自带的 **MCP stdio server**（`mcp-server.mjs`，只读、零依赖）：
 *   `tieba_list`（列帖）→ `tieba_thread`（读楼层 + 高赞回复）
 *
 * 不 import 插件内部模块、不调宿主 `ctx.tools.execute()`——插件升级不影响桥，
 * 而且 server 是只读的，桥不可能顺手发回帖。
 *
 * ## 降级
 *
 * 任何一步失败（插件没装、没登录、网络挂了、贴吧改版）都**不丢消息**：
 * 这一轮只是没有素材，QQ 消息照常转给她。
 *
 * @module modules/tieba-materials
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

import { McpStdioClient } from './mcpclient.js'
import { templatesOf, renderWithTemplates, fill } from './templates.js'

/** 契约版本（fish 的 `lib/contract.js` 里 `CONTRACT_VERSION`）。 */
export const CONTRACT_VERSION = 1

/** 素材来源名。要和 fish 设置里登记的名字一致。 */
export const SOURCE_NAME = 'tieba'

/** 贴吧帖子的固定 URL 形态。 */
export function threadUrl(tid) {
  return `https://tieba.baidu.com/p/${String(tid ?? '').trim()}`
}

/**
 * 解码可能 URL 编码的吧名。
 *
 * ## 为什么需要这一层
 *
 * 刷贴吧插件读页面时拿到的 `fname` 是 **URL 编码**的：
 * 「孙笑川」会变成 `%E5%AD%99%E7%AC%91%E5%B7%9D`。
 *
 * 上游（`dsh-tieba-dive`）目前会在自己的 `lib/tieba.js` 里解码，
 * 但那是**别人仓库里的补丁**——他升级依赖时这行就没了，
 * 而症状很隐蔽：风格库查不到东西、搜出来是 `%E5%AD%99` 这种乱码。
 *
 * 所以这一层放在**我们这边**：不管上游解没解，到我们手上的名字都得是真名。
 * 已经解码过的（普通中文）原样返回——`decodeURIComponent` 对它没有副作用。
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function decodeBarName(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  // 没有百分号 → 大概已经解码过了，别碰
  if (!s.includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    // 编码坏了（%zz 这种）→ 保留原样，别让一个坏字段毁掉整条
    return s
  }
}

/**
 * 把一个帖子的所有吧名字段规范化（解码）。
 *
 * @param {object} thread
 * @returns {object} 原对象（就地改，调用方已经在用它的引用）
 */
export function normalizeBarNames(thread) {
  if (!thread || typeof thread !== 'object') return thread
  for (const key of ['kw', 'fname', 'bar', 'barName']) {
    if (thread[key] === undefined || thread[key] === null) continue
    const v = decodeBarName(thread[key])
    if (v) thread[key] = v
  }
  return thread
}

/**
 * MCP 结果的统一收拾。
 *
 * 上游（`dsh-tieba-dive`）读页面时拿到的吧名是 URL 编码的。
 * 它自己在 `lib/tieba.js` 里解码了，但那是别人仓库里的补丁——
 * 他一升级就没了，而症状很隐蔽（风格库查不到、搜出乱码）。
 *
 * 所以这一层放在**我们这边**：不管上游解没解，到我们手上的都得是真名。
 *
 * @param {any} result MCP 返回的原始结果
 * @param {string} tool 工具名
 * @returns {any} 收拾过的结果
 */
export function normalizeMcpResult(result, tool) {
  if (!result || typeof result !== 'object') return result
  // 列表：threads[]
  if (Array.isArray(result.threads)) {
    for (const t of result.threads) normalizeBarNames(t)
  }
  // 单帖：顶层字段
  if (tool === 'tieba_thread') normalizeBarNames(result)
  return result
}

/**
 * 这个模块的简要介绍（给 UI 与文档用）。
 *
 * 一句话：把你在贴吧刷到的东西，按「带出处、带原话」的方式递给她，
 * 由她自己判断认不认 —— 不改她的人设。
 */
export const MODULE_INFO = Object.freeze({
  id: 'tieba-materials',
  title: '贴吧素材',
  oneLine: '把你在贴吧刷到的帖子，按「带出处、带原话」的方式递给她，由她自己判断认不认。',
  what: [
    '读你在贴吧刷到的帖子，取高赞回复当原话。',
    '按 fish 的素材契约组装：来源、帖子链接、时间、标题、原话。',
    '作为正文里的一段递进去——她读到的是「一句话」，不是一个结论。',
  ],
  notWhat: [
    '**不改她的人设**。人设是她的时间线，塞外部语料进去是替换，不是学习。',
    '**不代她下判断**。贴吧是别人的话，级别是「观点」，她可以不同意。',
    '**不碰贴吧账号**。只读，不发回帖、不发帖、不签到。',
  ],
  how: '刷贴吧插件（dsh-tieba-dive）的只读 MCP server → tieba_list / tieba_thread → 素材契约 → 正文。',
  needs: '装好刷贴吧插件并填了 BDUSS；否则这一轮只是没有素材，消息照常转。',
})

/**
 * 找到刷贴吧插件的 MCP server。
 *
 * @param {{ profileDir?: string, home?: string }} [opts]
 * @returns {{ path: string, found: boolean }}
 */
export function locateTiebaMcp(opts = {}) {
  const home = opts.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const profileDir = opts.profileDir
    ?? join(home, 'profiles', process.env.DSH_PROFILE || 'desktop')
  const candidates = [
    join(profileDir, 'node_modules', 'dsh-tieba-dive', 'mcp-server.mjs'),
    join(home, 'node_modules', 'dsh-tieba-dive', 'mcp-server.mjs'),
  ]
  for (const p of candidates) {
    if (existsSync(p)) return { path: p, found: true }
  }
  return { path: candidates[0], found: false }
}

/**
 * 把一个帖子组装成一条素材（契约形状）。
 *
 * ⚠ 原话**一个字都不改**（只裁首尾空白）——契约里这是硬规矩：
 *   能引用、能核对的东西，必须是原话。
 *
 * @param {object} thread  `tieba_thread` 的返回值
 * @param {{ maxQuotes?: number, now?: number }} [opts]
 * @returns {object | null} 素材对象；没有可用原话时返回 null
 */
export function buildMaterial(thread, opts = {}) {
  const { maxQuotes = 6, now = Date.now() } = opts
  const tid = String(thread?.tid ?? '').trim()
  if (!tid) return null

  const hot = Array.isArray(thread?.hotFloors) ? thread.hotFloors : []
  const quotes = []
  const seen = new Set()
  for (const f of hot) {
    const text = String(f?.text ?? '').trim()
    if (!text) continue
    if (text.length > 500) continue
    if (seen.has(text)) continue
    seen.add(text)
    quotes.push({
      text,
      kind: 'reply',
      by: f?.floor ? `第 ${f.floor} 楼` : '楼主人',
      like: Number(f?.likes ?? 0) || 0,
      url: threadUrl(tid),
    })
    if (quotes.length >= maxQuotes) break
  }

  const facts = []
  const replyCount = Number(thread?.reply ?? 0)
  if (replyCount) facts.push({ label: '回复数', value: String(replyCount), url: threadUrl(tid) })

  // facts 与 quotes 至少要有一个，否则算空素材
  if (!facts.length && !quotes.length) return null

  return {
    dshFishMaterial: CONTRACT_VERSION,
    source: SOURCE_NAME,
    key: threadUrl(tid),
    at: new Date(now).toISOString().slice(0, 10),
    title: String(thread?.title ?? '').trim().slice(0, 200),
    kind: 'opinion',
    facts,
    quotes,
    tags: thread?.kw ? [String(thread.kw)] : [],
  }
}

/**
 * 把一条素材渲染成正文里的一段。
 *
 * 形态刻意做成「她读到的一句话」而不是「资料卡」：
 *   ① 说清楚这是哪儿来的（不是她说的，也不是你说的）
 *   ② 原话逐条列出，不加评价
 *   ③ 链接给出去，让她能核对
 *
 * ⚠ 她可能把这段当成自己的判断交上来（这是 fish 那边 `lib/foreignline.js`
 *   在防的事）。所以这里明确写出「这不是你说的话」。
 *
 * ⚠ 原话**一个字都不改**（契约硬规矩），但**排版**可以处理：
 *   贴吧楼层里常带换行，直接拼「（153 赞）」会把句子拦腰截断。
 *   所以赞数与楼层号放在引用块的**末尾单独一行**，不插进原话中间。
 *
 * @param {object} material
 * @param {Record<string, string>} [tpls] 模板集合（不给就用默认）
 * @returns {string}
 */
export function renderMaterial(material, tpls) {
  if (!material) return ''
  const t = tpls ?? templatesOf({})
  const source = String(material.source ?? 'tieba')
  const lines = []
  const intro = fill(t.intro ?? '', { source, count: 1 })
  if (intro) lines.push(intro)
  if (material.title) {
    lines.push(`【${source}】${material.title}`)
  }
  for (const q of material.quotes ?? []) {
    // 原话照抄（含它自己的换行）
    const body = String(q.text ?? '')
    const meta = [q.like ? `${q.like} 赞` : '', q.by ? String(q.by) : ''].filter(Boolean).join(' · ')
    lines.push(fill(t.quoteLine ?? '· {text}{meta}', { text: body, meta: meta ? `（${meta}）` : '' }))
  }
  if (material.key) {
    lines.push(`（出处：${material.key}）`)
  }
  return lines.join('\n')
}

/**
 * 贴吧素材模块。
 *
 * 用法：
 * ```js
 * const mod = createTiebaMaterials({ config })
 * await mod.pick({ bars: ['大肥鱼'], limit: 1 })
 * const text = mod.renderPending()
 * ```
 */
export class TiebaMaterials {
  /**
   * @param {{ config?: any, log?: any, profileDir?: string, home?: string }} [opts]
   */
  constructor(opts = {}) {
    this.config = opts.config ?? {}
    this.log = opts.log
    this.profileDir = opts.profileDir
    this.home = opts.home
    /** @type {McpStdioClient | null} */
    this.client = null
    /** 本轮挑中的素材（渲染给 fish 的正文用） */
    this.pending = []
    /**
     * 后台刷到的帖子池子。
     *
     * 后台那趟只取数、只记账，不叫醒也不塞正文（照 fish 刷 B 站那套）。
     * 她被叫住时从这里挑一条递给她；她也可以自己调 `tieba_look what=picked` 看。
     */
    this.picks = []
    /** 最近一次调用的诊断（UI 看得到） */
    this.diag = {
      available: false,
      reason: '',
      mcpPath: '',
      picked: 0,
      materials: 0,
      lastError: '',
      /** 后台累计刷到多少条 */
      browsed: 0,
      /** 上次后台刷的时间 */
      lastBrowseAt: 0,
      /** 池子里还剩几条 */
      pool: 0,
    }
  }

  /** 这个模块能不能用（插件装了没）。 */
  availability() {
    const loc = locateTiebaMcp({ profileDir: this.profileDir, home: this.home })
    this.diag.mcpPath = loc.path
    this.diag.available = loc.found
    if (!loc.found) {
      this.diag.reason = '没找到刷贴吧插件的 MCP server（dsh-tieba-dive 没装？）'
    } else {
      this.diag.reason = ''
    }
    return loc.found
  }

  /** 拿（或起）MCP 客户端。 */
  async client_() {
    if (this.client) return this.client
    const loc = locateTiebaMcp({ profileDir: this.profileDir, home: this.home })
    if (!loc.found) {
      throw new Error(this.diag.reason || '没找到刷贴吧插件')
    }
    const home = this.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
    // 用 DSH 自带的 node 起它；没有就用 PATH 上的 node
    const nodeExe = join(
      home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin', 'node.exe',
    )
    const command = existsSync(nodeExe) ? nodeExe : (process.execPath || 'node')
    this.client = new McpStdioClient({
      command,
      args: [loc.path],
      env: { DSH_HOME: home },
      timeoutMs: 30_000,
      label: '刷贴吧 MCP',
    })
    return this.client
  }

  /**
   * 挑一条贴吧素材。
   *
   * 怎么挑：按配置里的吧列表轮着来，每个吧取最新的帖子，读它的楼层，
   * 高赞回复就是原话。
   *
   * @param {{ bars?: string[], limit?: number, perBar?: number }} [opts]
   * @returns {Promise<{ ok: boolean, material: object | null, why: string }>}
   */
  async pick(opts = {}) {
    const cfg = this.config
    const bars = (Array.isArray(opts.bars) && opts.bars.length ? opts.bars : cfg?.tieba?.bars) || []
    const limit = Math.max(1, Math.round(Number(opts.limit ?? cfg?.tieba?.limit ?? 1) || 1))
    const perBar = Math.max(1, Math.round(Number(opts.perBar ?? cfg?.tieba?.perBar ?? 1) || 1))

    if (!this.availability()) {
      return { ok: false, material: null, why: this.diag.reason }
    }
    if (!bars.length) {
      this.diag.reason = '没配要读的吧'
      return { ok: false, material: null, why: this.diag.reason }
    }

    let client
    try {
      client = await this.client_()
    } catch (err) {
      this.diag.lastError = String(err?.message ?? err)
      this.diag.reason = '起不来刷贴吧插件'
      return { ok: false, material: null, why: this.diag.reason }
    }

    let threads = []
    try {
      const r = await client.call('tieba_list', { kw: String(bars[0]), pages: 1 }, normalizeMcpResult)
      threads = Array.isArray(r?.threads) ? r.threads : []
    } catch (err) {
      this.diag.lastError = String(err?.message ?? err)
      this.diag.reason = '列帖失败'
      return { ok: false, material: null, why: this.diag.reason }
    }

    let picked = null
    for (const t of threads.slice(0, perBar)) {
      try {
        const th = await client.call('tieba_thread', { tid: String(t.id) }, normalizeMcpResult)
        const m = buildMaterial({ ...th, tid: th?.tid ?? t.id, title: th?.title ?? t.title })
        if (m) { picked = m; break }
      } catch (err) {
        this.diag.lastError = String(err?.message ?? err)
      }
    }

    this.diag.picked = picked ? 1 : 0
    this.diag.materials = this.pending.length + (picked ? 1 : 0)
    this.diag.reason = picked ? '' : '这个吧里没读到有高赞回复的帖子'
    if (picked) this.pending.push(picked)
    return { ok: Boolean(picked), material: picked, why: this.diag.reason }
  }

  /**
   * 把本轮挑中的素材渲染成正文段落。
   *
   * ⚠ 走**模板**（`templates.js`）：交代句、条目排版都在配置里，UI 能改。
   *
   * @param {Record<string, string>} [tpls] 模板集合（不给就用默认）
   * @returns {string}
   */
  renderPending(tpls) {
    if (!this.pending.length) return ''
    const t = tpls ?? templatesOf(this.config)
    const label = this.config?.tieba?.sourceLabel || '贴吧'
    const text = this.pending
      .map((m) => renderWithTemplates(m, t, {
        source: label,
        bars: this.config?.tieba?.bars ?? [],
      }))
      .filter(Boolean)
      .join('\n\n')
    this.pending = []
    return text
  }

  // ---------- 后台安静刷（照 fish 刷 B 站那套）----------

  /**
   * 后台刷一轮：**只取数、只记账，不叫醒、不塞正文**。
   *
   * 照 fish 的 `quietBrowse`：
   *   - 刷到的帖子进一个「今天刷到的」池子（`picksToday`）
   *   - 她下次被叫住时，桥从池子里挑一条递给她
   *   - 她也可以自己调 `tieba_look what=picked` 看今天刷到了什么
   *
   * 为什么后台刷不直接塞正文：那样每次醒来都要读一堆不相干的东西，
   * 既费上下文，也会把别的材料挤掉。
   *
   * @param {{ bars?: string[], count?: number }} [opts]
   * @returns {Promise<{ ok: boolean, count: number, why: string }>}
   */
  async quietBrowse(opts = {}) {
    const cfg = this.config
    const bars = (Array.isArray(opts.bars) && opts.bars.length ? opts.bars : cfg?.tieba?.bars) || []
    const count = Math.max(1, Math.round(Number(opts.count ?? cfg?.tieba?.browsePerRound ?? 2) || 1))

    if (!this.availability()) return { ok: false, count: 0, why: this.diag.reason }
    if (!bars.length) {
      this.diag.reason = '没配要读的吧'
      return { ok: false, count: 0, why: this.diag.reason }
    }

    let client
    try {
      client = await this.client_()
    } catch (err) {
      this.diag.lastError = String(err?.message ?? err)
      this.diag.reason = '起不来刷贴吧插件'
      return { ok: false, count: 0, why: this.diag.reason }
    }

    // 每个吧取最新帖子，读标题与回复数（不去深读楼层 —— 后台那趟要轻）
    //
    // ⚠ 跳过置顶：置顶帖回复数都是 0，是公告不是内容。
    //   只刷置顶的话，她拿到的全是「本吧水楼」这种没营养的。
    const picked = []
    for (const bar of bars) {
      if (picked.length >= count) break
      try {
        const r = await client.call('tieba_list', { kw: String(bar), pages: 1 }, normalizeMcpResult)
        const threads = Array.isArray(r?.threads) ? r.threads : []
        // 先按回复数从多到少排（回复多的有内容），置顶往后放
        const ranked = [...threads].sort((a, b) => {
          const ap = /置顶/.test(String(a?.title ?? '')) ? 1 : 0
          const bp = /置顶/.test(String(b?.title ?? '')) ? 1 : 0
          if (ap !== bp) return ap - bp
          return (Number(b?.reply ?? 0) || 0) - (Number(a?.reply ?? 0) || 0)
        })
        for (const t of ranked) {
          if (picked.length >= count) break
          const key = `https://tieba.baidu.com/p/${String(t.id ?? '')}`
          if (this.picks.some((p) => p.key === key)) continue
          this.picks.push({
            key,
            tid: String(t.id ?? ''),
            title: String(t.title ?? '').trim().slice(0, 200),
            bar: String(bar),
            replyCount: Number(t.reply ?? 0) || 0,
            at: Date.now(),
          })
          picked.push(this.picks[this.picks.length - 1])
        }
      } catch (err) {
        this.diag.lastError = String(err?.message ?? err)
      }
    }

    this.diag.browsed = (this.diag.browsed ?? 0) + picked.length
    this.diag.reason = picked.length ? '' : '这次没刷到什么'
    this.diag.lastBrowseAt = Date.now()
    return { ok: picked.length > 0, count: picked.length, why: this.diag.reason }
  }

  /**
   * 今天后台刷到的帖子（还没递给她看的）。
   *
   * @returns {{ key: string, tid: string, title: string, bar: string, replyCount: number }[]}
   */
  pickedToday() {
    return this.picks.slice()
  }

  /**
   * 从后台刷到的池子里挑一条，组装成素材。
   *
   * 优先挑**回复多**的（那种楼里有东西），再按时间新的。
   *
   * @param {{ max?: number }} [opts]
   * @returns {Promise<object | null>}
   */
  async pickFromPool(opts = {}) {
    const max = Math.max(1, Math.round(Number(opts.max ?? this.config?.tieba?.limit ?? 1) || 1))
    if (!this.picks.length) return null

    const sorted = [...this.picks].sort((a, b) => {
      const byReply = (b.replyCount ?? 0) - (a.replyCount ?? 0)
      if (byReply) return byReply
      return (b.at ?? 0) - (a.at ?? 0)
    })

    let client
    try {
      client = await this.client_()
    } catch {
      return null
    }

    for (const p of sorted.slice(0, max * 2)) {
      try {
        const th = await client.call('tieba_thread', { tid: p.tid }, normalizeMcpResult)
        const m = buildMaterial({ ...th, tid: p.tid, title: th?.title ?? p.title })
        if (m) {
          // 用掉了就从池子里去掉（不重复递）
          this.picks = this.picks.filter((x) => x.key !== p.key)
          return m
        }
      } catch (err) {
        this.diag.lastError = String(err?.message ?? err)
      }
    }
    return null
  }

  /** 收工。 */
  dispose() {
    try { this.client?.dispose() } catch { /* ignore */ }
    this.client = null
  }
}

/**
 * 造一个模块实例。
 * @param {{ config?: any, log?: any }} [opts]
 * @returns {TiebaMaterials}
 */
export function createTiebaMaterials(opts = {}) {
  return new TiebaMaterials(opts)
}
