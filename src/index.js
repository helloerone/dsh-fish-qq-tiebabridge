/**
 * index.js —— dsh-fish-qq-tiebabridge 插件入口
 *
 * ## 这是什么
 *
 * 一个**独立的转发器**，把 QQ（经 OneBot v11）接进 `@ssamurias/dsh-fish`。
 *
 * ## 为什么不内置进 fish
 *
 * fish 的作者在 AGENTS.md §7 定了案：
 *   > 不要把任何 IM 协议、登录、收发塞进这个插件——桥是别人的独立进程
 *   > 所以桥应该只发 HTTP，完全不碰 DSH 进程与 instance.json
 *
 * 所以这个插件只做「翻译」：OneBot 的报文 ⇄ fish 的 /say 字段。
 *
 * ## 为什么不 followup 进会话
 *
 * 因为那样拿不到 `speakerId`。fish 认人靠 `who.id`（实测：同 id 改名换群仍合并成 1 个人），
 * 而 `sessionController.prompt()` 传不进 source 字段。只有 /say 这条水路能把它带进去。
 *
 * ## 数据流
 *
 *   OneBot WS/HTTP → 归一 → 处理媒体 → 映射 → POST fish:/say
 *                                                  ↓
 *                                            herReply 回来
 *                                                  ↓
 *                          OneBot send_group_msg ← 分段发送
 */

import { createServer } from 'node:http'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, writeFileSync } from 'node:fs'

import { loadConfig, saveConfig, defaultConfigPath, configExists, DEFAULTS } from './core/config.js'
import { createLogger } from './core/log.js'
import { readBody, sendJson, sendText, browserGuard, hostOk, markHostRoute, isHostRoute, sameOriginOk } from './core/http.js'
import { createListenBook } from './core/listen.js'
import { processMedia } from './core/mediaflow.js'
import { normalizeEvent, isSelfMessage, segmentsToText } from './onebot/events.js'
import { sendGroup, sendPrivate, getLoginInfo, getMsg, splitLongText } from './onebot/api.js'
import { createOneBotWs } from './onebot/ws.js'
import { toSayBody, shouldForward, groupChannel, privateChannel } from './fish/fields.js'
import { sayToFish, fishWhoami } from './fish/say.js'
import { createGroupBuffer, matchKeyword, stripAtMarks } from './core/buffer.js'
import { findNewImages, extractImagePaths, allowedImageDirs, imageSegment } from './core/outbound.js'
import { createTiebaMaterials, MODULE_INFO as TIEBA_MODULE_INFO } from './modules/tieba-materials.js'
import { registerTiebaLook } from './modules/tieba-tool.js'
import { templatesOf, renderDigest } from './modules/templates.js'
import { inspectConnections, runConnect, detectMessageChannelOwner } from './modules/connect.js'
import { findProfileDir } from './core/fishallow.js'

export const name = 'dsh-fish-qq-tiebabridge'

/**
 * 需要宿主的 webServer 服务。
 *
 * ⚠ 这条是 UI 能用的**唯一**原因。
 *
 * 之前 `inject = []`，UI 里用 `fetch('/dsh-fish-qq/health')` 相对路径 —— 我以为
 * 「Web 界面和 Host 同源」。**那是错的**：Web GUI 跑在宿主自己的端口（运行时
 * 上下文里的那个，比如 51355），而插件的管理口是另一个端口（默认 17892）。
 * 相对路径打过去，宿主回 404，UI 就一路报错。
 *
 * 正确姿势跟官方 dsh-unlag 一样：把路由注册到宿主的 webServer 上，
 * 于是 `/dsh-fish-qq/*` 真的在**网页自己的源**下，前端相对路径即可用，
 * 既不跨域、也不用知道端口号。
 *
 * webServer 不提供时（极老的宿主 / 纯 CLI 模式）插件照常跑，
 * 只是 UI 那部分不可用 —— 所以下面全部用 `ctx.get('webServer')` 兜底，不硬依赖。
 */
export const inject = ['webServer']

const ROUTE_PREFIX = '/dsh-fish-qq'

export function apply(ctx) {
  const dataDir = process.env.DSH_FISH_QQ_DATA
    || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-qq-bridge')

  // 宿主的语音识别服务：拿不到就 undefined，语音降级到配置的 API。
  //
  // ⚠ `ctx.speechToText` 是**懒加载**的服务属性：插件挂载顺序不同，
  //   在 apply 里可能还拿不到。所以每次处理消息时**重新取**（那时服务一定在了）。
  const grabSpeechToText = () => {
    try {
      // ⚠ 必须用 ctx.reflect.get，不能写 ctx.speechToText / ctx.get('speechToText')：
      //   Cordis 要求服务在 inject 里声明才能直接取，否则抛
      //   "cannot get property \"speechToText\" without inject"。
      //   reflect.get 绕开 inject 限制，取不到就返回 undefined（不抛）。
      const svc = ctx.reflect?.get?.('speechToText')
      if (!svc) return null
      if (typeof svc.resolve !== 'function') return null
      if (!state.sttSeen) {
        state.sttSeen = true
        const names = providerNames()
        state.log?.info?.(
          `已接上宿主语音服务：${names.map((p) => p.id).join('、') || '(识别器列表为空)'}`
          + '（语音转文字走本地模型，不外传音频）',
        )
      }
      return svc
    } catch (err) {
      if (!state.sttSeen) {
        state.sttSeen = true
        state.log?.warn?.(`取不到宿主语音服务：${err?.message ?? err}（语音降级到 API）`)
      }
      return null
    }
  }

  const state = {
    server: null,
    ws: null,
    listenPort: 0,
    log: null,
    listen: createListenBook(),
    /**
     * DSH 家目录与 profile 目录（找同级插件用）。
     *
     * 一次性算好存起来：找 profile 要翻目录，别在每个请求里重算。
     */
    home: process.env.DSH_HOME || join(homedir(), '.dsh'),
    profileDir: '',    /**
     * 群消息环形缓冲（供「唤醒时带上文」用）。
     *
     * 每条群消息都进（不管有没有唤醒她），
     * 她被唤醒时取最近 N 条拼在正文前面。
     */
    buffer: createGroupBuffer(),
    startedAt: Date.now(),
    /** 是否已把路由挂到宿主 webServer（同源，UI 走这条） */
    hostRoute: false,
    /** 宿主路由的注销函数 */
    hostDispose: null,
    onebotConnected: false,
    onebotSince: 0,
    onebotError: '',
    /**
     * 宿主的语音识别服务（`ctx.speechToText`）。
     *
     * DSH 里装着三个语音插件（本机都已启用）：
     *   - dsh-experimental-speech-to-text              服务本体
     *   - dsh-experimental-speech-to-text-sensevoice   本地 SenseVoice 模型
     *   - dsh-experimental-api-speech-to-text          API 方式
     *
     * 用户在 DSH 设置里下好的 SenseVoice 模型就在
     * `~/.dsh/speech-to-text/sensevoice/`。桥直接用它：
     * 本地跑、不花钱、不外传音频。
     *
     * ⚠ 宿主没挂这个服务时它是 undefined —— 语音降级到配置的 API。
     */
    speechToText: null,
    /** 宿主语音服务：有没有接上（只记一次，日志里报） */
    sttSeen: false,
    /**
     * 贴吧素材模块（可选）。
     *
     * 独立模块：把你在贴吧刷到的帖子按 fish 的「素材契约」递给她。
     * **不改她的人设** —— 她读到的是一句话，认不认是她的事。
     */
    tieba: null,
    /** 贴吧素材：上次递过的日期（cadence='daily' 时一天只递一次） */
    tiebaLastDay: '',
    /** 贴吧模块：注册 tieba_look 工具的注销函数 */
    tiebaDispose: null,
    /** 贴吧模块：后台定时刷的定时器 */
    tiebaTimer: null,
    /** 后台刷的记账：今天刷了几趟、最后一次什么时候 */
    tiebaBrowseDay: '',
    tiebaBrowseCount: 0,
    tiebaBrowseAt: 0,
    stats: {
      received: 0,
      forwarded: 0,
      skipped: 0,
      replied: 0,
      sent: 0,
      failed: 0,
      mediaOk: 0,
      mediaFail: 0,
      /**
       * 收到的心跳/通知/请求事件数。
       *
       * ⚠ NapCat 的 `heartInterval: 3000` → **每 3 秒一条** meta_event。
       *   这些不是消息，不该混进「收到 / 跳过」统计，也不该挤掉
       *   「最近处理」里的真实记录 —— 之前一次心跳就把面板刷爆了，
       *   真正的群消息反而看不见。
       */
      events: 0,
    },
    recent: [],
  }

  // 找装了 fish 的那个 profile 目录。
  //
  // 为什么在这里（而不是每个请求里）算：找同级插件（刷贴吧插件、官方 QQ 桥）
  // 都要用它，而找法要翻目录 —— 每个请求重算一次太浪费。
  // 找不到就留空，findInstalledPackage 会自己返回「没装」。
  state.profileDir = findProfileDir('')

  const RECENT_MAX = 80

  // ---------- 基础 ----------

  function ensureLogger(cfg) {
    if (state.log) return state.log
    state.log = createLogger({
      file: join(dataDir, 'logs', 'fish-qq-bridge.log'),
      level: process.env.DSH_FISH_QQ_DEBUG ? 'debug' : 'info',
      maxBytes: cfg.log.maxBytes,
      keep: cfg.log.keep,
    })
    return state.log
  }

  function note(entry) {
    state.recent.push({ at: Date.now(), ...entry })
    if (state.recent.length > RECENT_MAX) state.recent.shift()
  }

  /**
   * 宿主语音服务里有哪些识别器（给 UI 显示用）。
   *
   * ⚠ 只报名字与就绪状态，不碰音频、不调识别。
   *
   * @returns {{ id: string, ready: boolean }[]}
   */
  function providerNames() {
    const svc = grabSpeechToText()
    if (!svc) return []
    try {
      const snap = typeof svc.snapshot === 'function' ? svc.snapshot() : null
      const list = Array.isArray(snap?.providers) ? snap.providers : []
      return list.map((p) => ({
        id: String(p?.id ?? ''),
        ready: (p?.preparation?.phase ?? 'ready') === 'ready',
      }))
    } catch {
      return []
    }
  }

  /**
   * 统一的「发消息」出口：WS 优先，HTTP 兜底。
   * @param {any} cfg
   * @param {'group'|'private'} kind
   * @param {string} target
   * @param {string} text
   */
  async function sendOut(cfg, kind, target, text) {
    // ⚠ dryRun：**只演练，不真发**（测试与调试用）
    if (cfg.behavior?.dryRun === true) {
      state.log?.info?.(`[dryRun] 本该发给 ${kind}:${target}：${String(text).slice(0, 60)}`)
      return { ok: true, error: '', dryRun: true }
    }
    if (cfg.onebotMode === 'ws' && state.ws?.isConnected()) {
      const action = kind === 'group' ? 'send_group_msg' : 'send_private_msg'
      const params = kind === 'group'
        ? { group_id: Number(target), message: [{ type: 'text', data: { text } }] }
        : { user_id: Number(target), message: [{ type: 'text', data: { text } }] }
      const r = await state.ws.call(action, params, 30_000)
      return { ok: r.ok, error: r.error }
    }
    // HTTP 兜底
    const opts = { token: cfg.onebotToken }
    const r = kind === 'group'
      ? await sendGroup(cfg.onebotApi, target, text, opts)
      : await sendPrivate(cfg.onebotApi, target, text, opts)
    return { ok: r.ok, error: r.error }
  }

  /**
   * 发一张图片回 QQ（OneBot v11 的 image 段）。
   *
   * ⚠ dryRun 时只记日志，不真发。
   *
   * @param {any} cfg
   * @param {'group'|'private'} kind
   * @param {string|number} target
   * @param {string} path  本地绝对路径
   */
  async function sendImageOut(cfg, kind, target, path) {
    const seg = imageSegment(path)
    if (cfg.behavior?.dryRun === true) {
      state.log?.info?.(`[dryRun] 本该发图给 ${kind}:${target}：${path}`)
      return { ok: true, error: '', dryRun: true }
    }
    if (cfg.onebotMode === 'ws' && state.ws?.isConnected()) {
      const action = kind === 'group' ? 'send_group_msg' : 'send_private_msg'
      const params = kind === 'group'
        ? { group_id: Number(target), message: [seg] }
        : { user_id: Number(target), message: [seg] }
      const r = await state.ws.call(action, params, 30_000)
      return { ok: r.ok, error: r.error }
    }
    // HTTP 兜底：直接调 OneBot 的动作（api.js 的 sendGroup 只发文字）
    const { callAction } = await import('./onebot/api.js')
    const action = kind === 'group' ? 'send_group_msg' : 'send_private_msg'
    const params = kind === 'group'
      ? { group_id: Number(target), message: [seg] }
      : { user_id: Number(target), message: [seg] }
    const r = await callAction(cfg.onebotApi, action, params, { token: cfg.onebotToken, timeoutMs: 60_000 })
    return { ok: r.ok, error: r.error }
  }

  /**
   * 取被引用那条消息的原文（读「引用的对话」）。
   *
   * OneBot 的 reply 段只给 message_id 不给内容，只能回查 `get_msg`。
   *
   * ⚠ 这是**读操作**：与发消息无关，dryRun 时也照查。
   *   查不到就返回空串 —— 正文里保留 `[引用了一条消息]` 占位，主流程不受影响。
   *
   * @param {any} cfg
   * @param {string} messageId
   * @returns {Promise<string>} 拼好的引用块（空 = 没查到）
   */
  async function fetchQuoted(cfg, messageId) {
    const id = /^\d+$/.test(String(messageId)) ? Number(messageId) : String(messageId)
    let data = null
    try {
      if (cfg.onebotMode === 'ws' && state.ws?.isConnected()) {
        const r = await state.ws.call('get_msg', { message_id: id }, 10_000)
        if (r?.ok && r.data) data = r.data
      }
      if (!data && cfg.onebotApi) {
        const r = await getMsg(cfg.onebotApi, id, { token: cfg.onebotToken })
        if (r?.ok && r.data) data = r.data
      }
    } catch {
      return ''
    }
    if (!data) return ''
    const sender = data.sender ?? {}
    const who = String(sender.card || sender.nickname || sender.user_id || '某人').trim() || '某人'
    const text = segmentsToText(data.message ?? '', cfg.selfQQ).text.trim()
    if (!text) return ''
    const clip = text.length > 300 ? `${text.slice(0, 300)}…` : text
    return `（他引用了之前的一条消息）\n${who}：${clip}\n——以上是那条被引用的话——`
  }

  /**
   * 收这一轮她产出该发的图片。
   *
   * 两条来源，谁先有算谁：
   *   ① 她的正文里写了 `![图](路径)` → 直接用那个路径
   *   ② 生图插件的索引里，本轮之后新产生的、属于她这条会话的图
   *
   * @param {string} reply  她的话
   * @param {{ since: number, sessionId?: string, limit?: number }} opts
   * @returns {string[]} 图片路径
   */
  function collectOutboundImages(reply, opts = {}) {
    const limit = Math.max(0, Math.round(Number(opts.limit ?? 1) || 0))
    if (!limit) return []
    const out = []

    // ① 正文里的 markdown 图片
    for (const p of extractImagePaths(reply, { allowDirs: allowedImageDirs() })) {
      if (!out.includes(p)) out.push(p)
      if (out.length >= limit) return out
    }

    // ② 生图索引里新产生的
    const since = Number(opts.since) || 0
    if (since) {
      for (const img of findNewImages({ since, sessionId: opts.sessionId, limit: limit - out.length })) {
        if (!out.includes(img.file)) out.push(img.file)
      }
    }
    return out.slice(0, limit)
  }

  /** WS 上也用同样的方式取登录信息。 */
  async function fetchLoginInfo(cfg) {
    if (cfg.onebotMode === 'ws' && state.ws?.isConnected()) {
      const r = await state.ws.call('get_login_info', {}, 8000)
      if (!r.ok) return { ok: false, userId: '', nickname: '', error: r.error }
      return {
        ok: true,
        userId: String(r.data?.user_id ?? ''),
        nickname: String(r.data?.nickname ?? ''),
        error: '',
      }
    }
    return getLoginInfo(cfg.onebotApi, { token: cfg.onebotToken, timeoutMs: 8000 })
  }

  /**
   * 起贴吧模块：给她注册 `tieba_look` 工具 + 开后台定时刷。
   *
   * ## 两件事，对应 fish 刷 B 站的两条路
   *
   * ① **她自己去翻**（`tieba_look`）：她在会话里说「我去看看贴吧」，
   *    或者自己决定去看看——工具在她手边，她想调就调。
   *    这条路**要她自己在 allow 名单里**（工具面是收窄的，
   *    「能力扩展」页能一键放行）。
   *
   * ② **后台安静刷**（定时）：照 fish 的 `quietBrowse` ——
   *    只取数、只记账，**不叫醒、不塞正文**。刷到的进池子，
   *    下次她被叫住时从池子里挑一条递给她。
   *
   * @param {any} ctx
   * @param {any} log
   */
  function startTiebaModule(ctx, log) {
    const getConfig = () => loadConfig().config

    // ① 给她注册工具
    try {
      // ⚠ 必须用 ctx.reflect.get('tools')，不能写 ctx.tools：
      //   Cordis 的 ctx 是代理，没在 inject 里声明过的服务一访问就抛
      //   `cannot get property "tools" without inject`。
      //   reflect.get 绕开 inject 限制（取不到返回 undefined，不抛）。
      const tools = ctx?.reflect?.get?.('tools') ?? ctx?.tools
      if (tools && typeof tools.register === 'function') {
        state.tiebaDispose = registerTiebaLook(ctx, {
          getConfig,
          log,
          // ⚠ 模块实例要**延迟取**：注册这一刻它可能还没建（state.tieba 是 null），
          //   所以传一个 getter，执行时再拿。
          getModule: () => {
            if (!state.tieba) state.tieba = createTiebaMaterials({ config: getConfig(), log })
            state.tieba.config = getConfig()
            return state.tieba
          },
          tools,
        })
        log.info('已给她注册 tieba_look（她想自己翻贴吧时用）')
      } else {
        log.warn('宿主没给 tools 服务，tieba_look 注册不了（她没法自己翻贴吧）')
      }
    } catch (err) {
      log.warn(`注册 tieba_look 失败：${err?.message ?? err}`)
    }

    // ② 后台定时刷
    const timer = setInterval(() => {
      const cfg = getConfig()
      if (!cfg.tieba?.enabled) return
      if (!cfg.tieba?.autoBrowse) return
      // 一天最多几趟
      const perDay = Math.max(0, Number(cfg.tieba.browsePerDay ?? 0) || 0)
      if (!perDay) return
      const today = new Date().toISOString().slice(0, 10)
      // ⚠ 跨零点要重置计数（否则昨天的次数算到今天头上，一整天都不刷）
      if (state.tiebaBrowseDay !== today) {
        state.tiebaBrowseDay = today
        state.tiebaBrowseCount = 0
      }
      // 今天的次数用完了
      if (state.tiebaBrowseCount >= perDay) return
      // 别太频繁（网络抖动别变成每分钟撞墙）
      const gap = Math.max(5, Number(cfg.tieba.browseGapMin ?? 30) || 30) * 60_000
      if (Date.now() - (state.tiebaBrowseAt || 0) < gap) return

      state.tiebaBrowseAt = Date.now()
      state.tiebaBrowseCount = (state.tiebaBrowseCount ?? 0) + 1
      if (!state.tieba) state.tieba = createTiebaMaterials({ config: cfg, log })
      state.tieba.config = cfg
      state.tieba.quietBrowse({ count: cfg.tieba.browsePerRound ?? 2 })
        .then((r) => {
          if (r.ok) {
            log.info(`后台刷到 ${r.count} 条（池子里 ${state.tieba.picks.length} 条，今天第 ${state.tiebaBrowseCount} 趟）`)
          } else {
            log.debug(`后台刷没刷到：${r.why}`)
          }
        })
        .catch((err) => log.warn(`后台刷出错：${err?.message ?? err}`))
    // ⚠ tick 间隔要**短于** gap 闸门，否则实际频率由 tick 决定、gap 形同虚设。
    //   5 分钟一 tick + 30 分钟 gap → 实际每 30 分钟一趟（tick 到点但被 gap 挡住）。
    //   跟 fish 的 quietBrowse 一样（那边也是「尝试本身也隔开，别每分钟撞墙」）。
    }, 5 * 60_000)
    timer.unref?.()
    state.tiebaTimer = timer
  }

  /**
   * 取一条贴吧素材（要递给她的一段话）。
   *
   * ## 什么时候递
   *
   * 只在**她正跟你说话**的时候递：私聊一律递；群里只在被唤醒时递
   * （@ 她或喊她名字）。日常群消息不带，免得每条都夹一段。
   *
   * ## 为什么不改人设
   *
   * 人设（`~/.dsh-fish/home/她的身份.md`）是她的**时间线**：
   * 她自己一天天写下来的东西、她「你还不会」的那些、她已经站住过的判断。
   * 往里塞贴吧语料，等于让外部语感覆盖掉她的成长记录 —— 那不是学习，是替换。
   *
   * 素材是另一回事：一条带出处、带原话、可核对的话进她的上下文，
   * 她读到了、可以不同意、可以只挂在那句话的具体地方上说点什么。
   * **认不认是她的事。**
   *
   * ## 失败怎么办
   *
   * **什么都不做。** 插件没装、没登录、网络挂了、贴吧改版——都只是这一轮
   * 没有素材，消息照常转给她。绝不因为素材失败而丢消息。
   *
   * @param {any} cfg
   * @returns {Promise<string>} 正文段落（空 = 没有素材）
   */
  async function pickTiebaMaterial(cfg) {
    if (!cfg.tieba?.enabled) return ''
    if (!cfg.tieba.bars?.length) {
      state.log?.debug?.('贴吧素材：没配要读的吧')
      return ''
    }

    // cadence='daily'：一天只递一次
    const today = new Date().toISOString().slice(0, 10)
    if (cfg.tieba.cadence !== 'every' && state.tiebaLastDay === today) return ''

    if (!state.tieba) {
      state.tieba = createTiebaMaterials({ config: cfg, log: state.log })
    }
    const mod = state.tieba
    mod.config = cfg

    try {
      const r = await mod.pick({ limit: cfg.tieba.limit, perBar: cfg.tieba.perBar })
      if (!r.ok) {
        state.log?.debug?.(`贴吧素材没取到：${r.why}`)
        return ''
      }
      state.tiebaLastDay = today
      const tpls = templatesOf(cfg)
      const text = mod.renderPending(tpls)
      state.log?.info?.(`递了一条贴吧素材：${r.material?.title || '(无标题)'}`)
      return text
    } catch (err) {
      state.log?.warn?.(`贴吧素材出错：${err?.message ?? err}`)
      return ''
    }
  }

  /**
   * 后台刷完之后的便条（一行）。
   *
   * 照 fish 刷 B 站的做法：**不叫醒、不塞正文**，
   * 只是下次她被叫住时带一句「今天刷到了 N 条」。
   *
   * @param {any} cfg
   * @returns {string}
   */
  function tiebaDigestLine(cfg) {
    if (!cfg.tieba?.enabled) return ''
    if (!cfg.tieba?.digest) return ''
    const mod = state.tieba
    const count = mod?.picksToday?.().length ?? 0
    if (!count) return ''
    const tpls = templatesOf(cfg)
    return renderDigest(count, tpls, {
      source: cfg.tieba.sourceLabel || '贴吧',
      bars: cfg.tieba.bars ?? [],
    })
  }

  // ---------- 核心：处理一条事件 ----------
  /**
   * @param {any} raw   OneBot 原始事件
   * @param {any} cfg
   */
  async function handleEvent(raw, cfg) {
    const log = ensureLogger(cfg)

    // 0) 心跳 / 通知 / 请求 —— 这些**不是消息**。
    //
    // ⚠ 为什么要单独分流：
    //   NapCat 的 `heartInterval: 3000` → 每 3 秒推一条 meta_event（心跳）。
    //   之前这些会走进归一、失败、记进「跳过」统计、还占掉「最近处理」的槽位，
    //   结果面板里全是心跳，真正的群消息一条都看不见。
    //
    //   现在：只单独计数，不进统计、不进「最近处理」、不写日志。
    const postType = String(raw?.post_type ?? '')
    if (postType && postType !== 'message') {
      state.stats.events += 1
      return { ok: true, skipped: `非消息事件（post_type=${postType}）`, quiet: true }
    }

    state.stats.received += 1

    // 1) 挡自己发的（防自激循环）
    if (isSelfMessage(raw, cfg.selfQQ)) {
      state.stats.skipped += 1
      note({ kind: 'skip', why: '自己发的' })
      return { ok: true, skipped: '自己发的' }
    }

    // 2) 归一
    const norm = normalizeEvent(raw, { selfId: cfg.selfQQ })
    if (!norm.ok) {
      state.stats.skipped += 1
      note({ kind: 'skip', why: norm.why })
      log.debug(`跳过：${norm.why}`)
      return { ok: true, skipped: norm.why }
    }
    const msg = norm.msg

    // 2b) 群消息：先取「刚才的对话」，再把当前这条推进缓冲 ——
    //     顺序很重要：先取后压，当前这条才不会把自己算进上文。
    //
    //     ⚠ 上文只带在「被唤醒」的那一条上（「接着听」的后续条不带，
    //     否则她被同一段话刷屏）。
    let contextText = ''
    const willWake = msg.type === 'group'
      && (msg.atSelf || matchKeyword(stripAtMarks(msg.text), cfg.groups?.keywords).hit)
    if (willWake && Number(cfg.groups.contextMessages) > 0) {
      const key = groupChannel(msg.groupId)
      const built = state.buffer.buildContext(key, {
        count: cfg.groups.contextMessages,
        now: Date.now(),
        maxCharsPerLine: 200,
      })
      contextText = built.text
      if (contextText) log.debug(`带上文 ${built.count} 条（${key}）`)
    }

    // 当前这条进缓冲（不管有没有唤醒她）
    if (msg.type === 'group') {
      const key = groupChannel(msg.groupId)
      state.buffer.push(key, {
        speaker: msg.speaker,
        text: msg.text,
        isOwner: Boolean(cfg.ownerQQ) && String(msg.userId) === cfg.ownerQQ,
        atSelf: Boolean(msg.atSelf),
      })
    }

    // 3) 该不该转（白名单 / @ / 唤醒词）
    const gate = shouldForward(msg, cfg)
    let forward = gate.forward
    let why = gate.why
    const wake = gate.wake ?? ''

    // 3b) 群：没 @ 但还在「接着听」窗口里 → 也转
    if (!forward && msg.type === 'group' && cfg.groups.requireAt !== false) {
      const key = groupChannel(msg.groupId)
      const peek = state.listen.peek(key)
      if (peek.open) {
        forward = true
        why = `接听中（剩 ${peek.left} 条）`
      }
    }

    if (!forward) {
      state.stats.skipped += 1
      note({ kind: 'skip', why, group: msg.groupId, user: msg.userId })
      log.debug(`不转：${why}`)
      return { ok: true, skipped: why }
    }

    // 4) 处理媒体（图片 / 语音 / 视频）
    let media = { imageDataUrl: '', extraText: '', notes: [] }
    try {
      media = await processMedia(msg, cfg, {
        log,
        dataDir,
        // 宿主的语音识别服务（SenseVoice 等）。拿不到就 undefined。
        speechToText: grabSpeechToText(),
        callOneBot: async (action, params) => {
          if (cfg.onebotMode === 'ws' && state.ws?.isConnected()) {
            return state.ws.call(action, params, 20_000)
          }
          const { callAction } = await import('./onebot/api.js')
          return callAction(cfg.onebotApi, action, params, { token: cfg.onebotToken, timeoutMs: 20_000 })
        },
      })
      if (media.notes.length) {
        state.stats.mediaOk += 1
        log.debug(`媒体：${media.notes.join('；')}`)
      }
    } catch (err) {
      state.stats.mediaFail += 1
      log.warn(`媒体处理抛错：${err?.message ?? err}`)
    }

    // 5) 引用回查：他这条是引用了之前一句话说的 → 取原文一起带过去
    //    （读操作；查不到就留正文里的 [引用了一条消息] 占位，不影响转发）
    let quotedText = ''
    if (msg.replyTo && cfg.behavior?.fetchReplied !== false) {
      quotedText = await fetchQuoted(cfg, msg.replyTo)
      if (quotedText) log.debug('带回引用原文')
    }

    // 5c) 贴吧素材：她正跟你说话时，递一条你在贴吧刷到的（一句话，不改她人设）
    //
    // ⚠ 什么时候递：
    //   - 私聊：一律递（她正在跟你说话，这时候带一句最自然）
    //   - 群里：只在**被唤醒**时递（@ 她或喊她名字）；日常群消息不带，
    //     免得每条都夹一段。
    let materialText = ''
    let digestText = ''
    if (msg.type === 'private' || wake) {
      materialText = await pickTiebaMaterial(cfg)
      // 后台刷到的便条（一行）：只在**没递素材**时带，
      // 否则两段贴吧内容挤在一起，她读着累。
      if (!materialText) digestText = tiebaDigestLine(cfg)
    }

    // 5b) 映射成 fish 的字段
    const mapped = toSayBody(msg, {
      ownerQQ: cfg.ownerQQ,
      privateRoom: cfg.private.room,
      // ⚠ 上文/引用只作为正文的一段带过去；owner 语义不受影响（见 fields.js 的说明）
      contextText,
      quotedText,
    })
    if (mapped.skip) {
      state.stats.skipped += 1
      note({ kind: 'skip', why: mapped.skip })
      return { ok: true, skipped: mapped.skip }
    }

    // 贴吧素材放在正文最前面：它是「你刚刷到的」，属于背景的一部分
    if (materialText) mapped.body.text = materialText + '\n\n' + mapped.body.text
    // 便条放在素材之后：一句「今天刷到了 N 条」，让她知道还有东西可以自己翻
    if (digestText) mapped.body.text = mapped.body.text + '\n\n' + digestText

    // 拼上媒体补充说明
    if (media.extraText) mapped.body.text = mapped.body.text + media.extraText
    // 图片：fish 的 image 字段（base64 data URL）
    if (media.imageDataUrl) mapped.body.image = media.imageDataUrl
    delete mapped.body.imageUrls

    // 6) 被唤醒的（@ 或关键词）开接听窗；因接听而转的消耗一次配额
    if (msg.type === 'group') {
      const key = groupChannel(msg.groupId)
      if (wake === 'at' || wake === 'keyword') {
        const r = state.listen.open(key, {
          after: cfg.groups.listenAfter,
          seconds: cfg.groups.listenSeconds,
        })
        if (r.opened) {
          log.debug(`群 ${msg.groupId} 开接听窗（${wake === 'keyword' ? '关键词' : '@'}）：${r.after} 条 / ${r.seconds} 秒`)
        }
      } else {
        state.listen.consume(key)
      }
    }

    // 7) 递给她
    state.stats.forwarded += 1
    // 记下「本轮开始」的时间 —— 出站图片只认这之后新产生的
    const turnStartedAt = Date.now()
    log.info(`转给 fish：${msg.type} ${msg.type === 'group' ? `群${msg.groupId}` : '私聊'} · ${msg.speaker}(${msg.userId}) · ${msg.text.slice(0, 40)}`)

    const said = await sayToFish(mapped.body, {
      host: cfg.fishHost,
      port: cfg.fishPort,
      timeoutMs: cfg.behavior.fishTimeoutMs,
      log,
    })

    if (!said.ok) {
      state.stats.failed += 1
      note({ kind: 'say-fail', error: said.error, group: msg.groupId, user: msg.userId })
      log.warn(`递给 fish 失败：${said.error}`)
      return { ok: false, error: said.error }
    }

    // 记下「递给她的是什么」——调试上文拼接时要看这个
    note({
      kind: 'sent',
      group: msg.groupId,
      user: msg.userId,
      wake,
      hasContext: Boolean(contextText),
      contextCount: contextText ? contextText.split('\n').length - 2 : 0,
      sent: String(mapped.body.text ?? '').slice(0, 600),
      owner: mapped.body.owner === true,
    })

    // 8) 出站图片：她画的图 → 发回 QQ
    //
    // ⚠ 时间窗是硬约束：只认「本轮之后新产生的、属于她这条会话的」图。
    //   超窗的旧图不重发。
    // ⚠ 她没真留下文件 → 桥侧发不出，**不自作主张重画**
    //   （用户要求：要不要再画一次，由她自己决定）。
    let imagesSent = 0
    if (cfg.media?.outboundImage && Number(cfg.media?.outboundImageMax) > 0) {
      const paths = collectOutboundImages(said.reply, {
        since: turnStartedAt,
        sessionId: said.sessionId || '',
        limit: cfg.media.outboundImageMax,
      })
      for (const p of paths) {
        const r = await sendImageOut(cfg, msg.type, msg.type === 'group' ? msg.groupId : msg.userId, p)
        if (r.ok) {
          imagesSent += 1
          state.stats.sent += 1
        } else {
          state.stats.failed += 1
          log.warn(`发图片回 QQ 失败：${r.error}`)
          break
        }
      }
      if (imagesSent) log.info(`发出 ${imagesSent} 张图`)
    }

    // 9) 把她的回话发回去
    if (!said.reply) {
      note({ kind: 'no-reply', group: msg.groupId, user: msg.userId, ms: said.ms, images: imagesSent })
      return { ok: true, reply: '', ms: said.ms, sessionId: said.sessionId, imagesSent }
    }

    state.stats.replied += 1
    const parts = splitLongText(said.reply, cfg.behavior.maxReplyChars)
    let sent = 0
    for (const part of parts) {
      const r = await sendOut(cfg, msg.type, msg.type === 'group' ? msg.groupId : msg.userId, part)
      if (r.ok) {
        sent += 1
        state.stats.sent += 1
      } else {
        state.stats.failed += 1
        log.warn(`发回 QQ 失败：${r.error}`)
        break
      }
      if (parts.length > 1 && cfg.behavior.sendIntervalMs > 0) {
        await sleep(cfg.behavior.sendIntervalMs)
      }
    }

    note({
      kind: 'ok',
      group: msg.groupId,
      user: msg.userId,
      speaker: msg.speaker,
      chars: said.reply.length,
      parts: parts.length,
      sent,
      images: imagesSent,
      ms: said.ms,
      media: media.notes.length ? media.notes.join('；') : '',
    })

    log.info(`她回了 ${said.reply.length} 字，发出 ${sent}/${parts.length} 段（${said.ms}ms）`)
    return { ok: true, reply: said.reply, parts, sent, imagesSent, ms: said.ms, sessionId: said.sessionId }
  }

  // ---------- OneBot WebSocket ----------

  function startWs(cfg) {
    const log = ensureLogger(cfg)
    if (state.ws) {
      try { state.ws.close() } catch { /* ignore */ }
      state.ws = null
    }
    if (cfg.onebotMode !== 'ws') {
      log.info('OneBot 走 HTTP 上报模式（onebotMode=http）')
      return
    }
    if (!cfg.onebotWs) {
      log.warn('onebotWs 没配，跳过 WS 连接')
      return
    }
    state.ws = createOneBotWs({
      url: cfg.onebotWs,
      token: cfg.onebotWsToken,
      log,
      onEvent: (ev) => {
        // 事件处理是异步的，这里不 await（Notify 式）
        handleEvent(ev, loadConfig().config).catch((err) => {
          log.error(`处理事件抛错：${err?.message ?? err}`)
        })
      },
      onStateChange: (s) => {
        state.onebotConnected = s.connected
        state.onebotSince = s.since
        state.onebotError = s.error
      },
    })
    log.info(`OneBot WS 连接目标：${cfg.onebotWs}`)
  }

  // ---------- HTTP 服务（设置页 + HTTP 上报兜底）----------

  function startServer(cfg) {
    const log = ensureLogger(cfg)
    if (state.server) {
      if (state.listenPort === cfg.listenPort) return
      stopServer('端口改了')
    }

    const server = createServer(async (req, res) => {
      try {
        // ⚠ 不闭包 cfg：改了配置要立即生效
        handleRequest(req, res).catch((err) => {
          log.error('处理请求抛错：', err?.message ?? err)
          if (!res.writableEnded) sendJson(res, 500, { error: String(err?.message ?? err) })
        })
      } catch (err) {
        log.error('外层抛错：', err?.message ?? err)
        if (!res.writableEnded) sendJson(res, 500, { error: 'internal' })
      }
    })

    server.on('error', (err) => {
      log.error(`HTTP 服务起不来（端口 ${cfg.listenPort}）：${err?.message ?? err}`)
      if (err?.code === 'EADDRINUSE') log.error('端口被占了，换一个（config.listenPort）')
    })

    server.on('listening', () => {
      state.listenPort = cfg.listenPort
      log.info(`管理口起来了：http://${cfg.listenHost}:${cfg.listenPort}${ROUTE_PREFIX}`)
    })

    server.listen(cfg.listenPort, cfg.listenHost)
    state.server = server
  }

  function stopServer(why = '') {
    if (!state.server) return
    try { state.server.close() } catch { /* ignore */ }
    state.server = null
    if (why) state.log?.info(`管理口停了（${why}）`)
  }

  async function handleRequest(req, res) {
    const cfg = loadConfig().config
    const log = ensureLogger(cfg)
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname

    if (!path.startsWith(ROUTE_PREFIX)) return sendText(res, 404, '没有这一页')
    const route = path.slice(ROUTE_PREFIX.length) || '/'

    // 探活：不挡
    if (route === '/health') {
      return sendJson(res, 200, {
        ok: true,
        plugin: 'dsh-fish-qq-tiebabridge',
        version: versionOf(),
        enabled: cfg.enabled,
        onebot: state.onebotConnected,
        uptimeMs: Date.now() - state.startedAt,
      })
    }

    // 其余过浏览器闸
    const guard = browserGuard(req)
    if (guard.blocked) {
      log.warn(`挡住浏览器请求：${guard.why}`)
      return sendJson(res, 403, { error: '浏览器打不进来' })
    }
    // 宿主同源路由要单独验 Origin：同源网页自己会带 Origin 头，
    // 但别的网站也带 —— 不验就等于任何网页都能 POST /config 改配置。
    if (isHostRoute(req) && !sameOriginOk(req)) {
      log.warn('挡住非同源请求（宿主路由）')
      return sendJson(res, 403, { error: '非同源来源' })
    }
    // 自建端口那条路还要验 Host（挡 DNS rebinding）；宿主路由的 Host 是宿主的，别按插件端口判
    if (!isHostRoute(req) && !hostOk(req, cfg.listenPort)) return sendJson(res, 403, { error: 'Host 不对' })

    // OneBot HTTP 上报（onebotMode=http 时用）
    if (route === '/onebot') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' })
      if (!cfg.enabled) return sendJson(res, 200, { ok: true, skipped: '总开关关着' })
      let raw
      try { raw = JSON.parse(await readBody(req, 16 * 1024 * 1024)) } catch (err) {
        return sendJson(res, 400, { error: `body 不是 JSON：${err?.message ?? err}` })
      }
      const r = await handleEvent(raw, cfg)
      return sendJson(res, 200, { ok: true, ...r })
    }

    if (route === '/state') {
      // 一键连接的检查结果（只读，不改任何东西）。
      //
      // ⚠ 这里**主动探测**——用户在设置页要一眼看出：
      //   缺什么、谁在管消息通道、她调不调得到那只手。
      let connectInfo
      try {
        const r = await inspectConnections({ ctx, profileDir: state.profileDir, home: state.home })
        connectInfo = {
          steps: r.steps,
          channel: r.channel,
          ok: r.steps.filter((s) => !s.optional).every((s) => s.ok),
        }
      } catch (err) {
        connectInfo = { steps: [], channel: null, ok: false, error: String(err?.message ?? err) }
      }
      return sendJson(res, 200, {
        ok: true,
        plugin: 'dsh-fish-qq-tiebabridge',
        version: versionOf(),
        enabled: cfg.enabled,
        mode: cfg.onebotMode,
        onebot: {
          mode: cfg.onebotMode,
          ws: cfg.onebotWs,
          connected: state.onebotConnected,
          since: state.onebotSince,
          error: state.onebotError,
          api: cfg.onebotApi,
        },
        listen: {
          host: cfg.listenHost,
          port: cfg.listenPort,
          listening: Boolean(state.server),
          // UI 走哪条：宿主同源路由（正常）还是插件自建端口（退化）
          sameOrigin: state.hostRoute,
        },
        fish: { host: cfg.fishHost, port: cfg.fishPort },
        owner: { ownerQQ: cfg.ownerQQ ? maskQQ(cfg.ownerQQ) : '', selfQQ: cfg.selfQQ ? maskQQ(cfg.selfQQ) : '' },
        groups: cfg.groups,
        media: {
          image: cfg.media.image,
          speechToText: cfg.media.speechToText ? '(已配)' : '(未配)',
          ffmpeg: cfg.media.ffmpegPath || '(自动)',
        },
        asr: {
          /** 有没有识别器可用（宿主服务 / API / 本地命令） */
          configured: Boolean(
            grabSpeechToText()
            || String(cfg.asr?.apiKey ?? '').trim()
            || String(cfg.media?.speechToText ?? '').trim(),
          ),
          /**
           * 实际会走哪条路。
           * host = 宿主语音服务（DSH 设置里下好的 SenseVoice 等）
           */
          via: grabSpeechToText()
            ? 'host'
            : (String(cfg.asr?.apiKey ?? '').trim()
              ? 'api'
              : (String(cfg.media?.speechToText ?? '').trim() ? 'command' : 'none')),
          /** 宿主服务里已注册的识别器（名字 + 就绪状态） */
          providers: providerNames(),
          model: cfg.asr?.model || '',
          /** API Key 只报有没有，不报内容 */
          hasKey: Boolean(String(cfg.asr?.apiKey ?? '').trim()),
        },
        // 模块：贴吧素材
        modules: {          'tieba-materials': {
            ...TIEBA_MODULE_INFO,
            enabled: Boolean(cfg.tieba?.enabled),
            bars: cfg.tieba?.bars ?? [],
            /** 递给她时怎么称呼这个来源（默认「贴吧」） */
            sourceLabel: cfg.tieba?.sourceLabel || '贴吧',
            limit: cfg.tieba?.limit ?? 1,
            perBar: cfg.tieba?.perBar ?? 1,
            cadence: cfg.tieba?.cadence ?? 'daily',
            // 后台安静刷
            autoBrowse: Boolean(cfg.tieba?.autoBrowse),
            browsePerDay: cfg.tieba?.browsePerDay ?? 0,
            browsePerRound: cfg.tieba?.browsePerRound ?? 2,
            browseGapMin: cfg.tieba?.browseGapMin ?? 30,
            /** 便条开关 */
            digest: cfg.tieba?.digest !== false,
            /** 模板：UI 里显示当前生效的那些 */
            templates: templatesOf(cfg),
            /**
             * 运行时诊断：插件装了没、上次取到没有。
             *
             * ⚠ 这里**主动探测**一次（不等到真递素材时才知道）——
             *   用户在设置页要一眼看出「接上了没」。
             */
            diag: (() => {
              if (!state.tieba) state.tieba = createTiebaMaterials({ config: cfg, log: state.log })
              state.tieba.config = cfg
              state.tieba.availability()
              state.tieba.diag.pool = state.tieba.picks.length
              return state.tieba.diag
            })(),
          },
        },
        /** 一键连接的检查结果（上面算好的） */
        connect: connectInfo,
        stats: state.stats,
        listening: state.listen.snapshot(),
        // 群消息缓冲（供「唤醒时带上文」用）
        buffers: state.buffer.snapshot(),
        recent: state.recent.slice().reverse(),
        logFile: state.log?.file ?? '',
      })
    }

    if (route === '/selfcheck') {
      const checks = []
      checks.push({
        id: 'config', ok: configExists(), label: '配置文件',
        detail: configExists() ? defaultConfigPath() : '还没生成（先保存一次设置）',
      })
      const ownerOk = Boolean(cfg.ownerQQ)
      checks.push({
        id: 'owner', ok: ownerOk, label: '认人（ownerQQ）',
        detail: ownerOk ? `已填 ${maskQQ(cfg.ownerQQ)}` : '⚠ 没填。群里所有人的话都会被当成群友，她不会认你',
        fix: ownerOk ? '' : '在配置里填你自己的 QQ 号（config.ownerQQ）',
      })
      const selfOk = Boolean(cfg.selfQQ)
      checks.push({
        id: 'self', ok: selfOk, label: '机器人自己的 QQ（selfQQ）',
        detail: selfOk ? `已填 ${maskQQ(cfg.selfQQ)}` : '⚠ 没填。可能把她自己发的消息再转给她，形成循环',
        fix: selfOk ? '' : '点「自动探测」从 OneBot 取 get_login_info',
      })
      // OneBot
      const obOk = cfg.onebotMode === 'ws' ? state.onebotConnected : true
      checks.push({
        id: 'onebot', ok: obOk, label: 'OneBot 连接',
        detail: cfg.onebotMode === 'ws'
          ? (state.onebotConnected ? `已连上 ${cfg.onebotWs}` : `没连上 ${cfg.onebotWs}：${state.onebotError || '等待重连'}`)
          : `HTTP 模式：${cfg.onebotApi}`,
        fix: obOk ? '' : '确认 NapCat / SnowLuma 在运行，且 WS 地址与 token 对上',
      })
      // fish
      const who = await fishWhoami({ host: cfg.fishHost, port: cfg.fishPort, timeoutMs: 5000 })
      checks.push({
        id: 'fish', ok: who.ok, label: 'fish 桥接投递口',
        detail: who.detail,
        fix: who.ok ? '' : '打开 fish 设置 →「桥接投递口」→ 端口，填与这里一致的端口',
      })
      const groupsOk = Array.isArray(cfg.groups.allow) && cfg.groups.allow.length > 0
      checks.push({
        id: 'groups', ok: groupsOk, label: '群白名单',
        detail: groupsOk ? `${cfg.groups.allow.length} 个群：${cfg.groups.allow.join(', ')}` : '空（一个群都不接）',
        fix: groupsOk ? '' : '按需在配置里加群号',
      })
      const bad = checks.filter((c) => !c.ok)
      return sendJson(res, 200, {
        ok: bad.length === 0,
        summary: bad.length ? `${bad.length} 项要注意：${bad.map((c) => c.label).join('、')}` : '全部正常',
        checks,
      })
    }

    if (route === '/config') {
      if (req.method === 'GET') {
        return sendJson(res, 200, { config: cfg, file: defaultConfigPath(), defaults: DEFAULTS })
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        let patch
        try { patch = JSON.parse(await readBody(req, 256 * 1024)) } catch (err) {
          return sendJson(res, 400, { error: `body 不是 JSON：${err?.message ?? err}` })
        }
        const next = saveConfig(patch)
        log.info(`配置已保存：${Object.keys(patch).join(',')}`)
        if (next.listenPort !== state.listenPort) startServer(next)
        if (next.onebotWs !== cfg.onebotWs || next.onebotWsToken !== cfg.onebotWsToken || next.onebotMode !== cfg.onebotMode) {
          startWs(next)
        }
        return sendJson(res, 200, { ok: true, config: next })
      }
      return sendJson(res, 405, { error: '只支持 GET / POST' })
    }

    if (route === '/detect-self') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' })
      const api = await fetchLoginInfo(cfg)
      if (!api.ok) return sendJson(res, 502, { ok: false, error: api.error })
      const next = saveConfig({ selfQQ: api.userId })
      return sendJson(res, 200, { ok: true, selfQQ: api.userId, nickname: api.nickname, config: next })
    }

    if (route === '/test-say') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' })
      let body = {}
      try { body = JSON.parse(await readBody(req, 64 * 1024)) } catch { /* 默认 */ }
      const text = String(body.text ?? '桥接测试：这条是从 dsh-fish-qq-tiebabridge 直接发过来的。')
      const r = await sayToFish({
        text, scene: 'private', channel: 'qq-test', speaker: '测试', speakerId: '00000',
      }, { host: cfg.fishHost, port: cfg.fishPort, timeoutMs: cfg.behavior.fishTimeoutMs, log })
      return sendJson(res, r.ok ? 200 : 502, r)
    }

    // ---- 一键连接：检查 + 该改的改 ----
    //
    // GET  = 只检查，不改任何东西（UI 打开时用）
    // POST = 执行（放行工具名 + 当场换刀）
    if (route === '/connect') {
      const profileDir = state.profileDir || undefined
      const opts = { ctx, profileDir, home: state.home, config: cfg, log: state.log }
      if (req.method === 'POST') {
        const r = await runConnect(opts)
        state.log?.info?.(`一键连接：${r.summary}${r.changed.length ? `（${r.changed.join('、')}）` : ''}`)
        return sendJson(res, 200, r)
      }
      const r = await inspectConnections(opts)
      return sendJson(res, 200, { ok: r.ok, steps: r.steps, channel: r.channel })
    }

    // ---- 能力扩展：探测 fish 能补什么 ----
    if (route === '/extensions') {
      const { probeAll, planAllow } = await import('./core/extend.js')
      const { readKnownTools, readFishAllow } = await import('./core/fishallow.js')
      const fishAllow = readFishAllow()
      // 宿主此刻真实注册了哪些工具名 —— 拿不到就是 null（不冒充「不存在」）
      const known = await readKnownTools(ctx)
      // ⚠ 顺序有讲究：known 要先拿到，probeAll 才能判断「桥自己注册的工具在不在名册里」
      const list = probeAll({ knownTools: known.names })
      return sendJson(res, 200, {
        ok: true,
        fishAllow,
        // 名册的来源与可信度：sure=false 表示「没拿到名册」，不是「工具不存在」
        knownTools: { count: known.names ? known.names.length : 0, sure: Boolean(known.names), source: known.source },
        extensions: list.map((e) => {
          const allowed = e.tools.filter((t) => fishAllow.includes(t))
          // 这个扩展的工具名，在宿主名册里到底认不认
          const names = known.names
            ? { known: e.tools.filter((t) => known.names.includes(t)), unknown: e.tools.filter((t) => !known.names.includes(t)) }
            : { known: [], unknown: [] }
          return {
            ...e,
            canAdd: e.installed && allowed.length < e.tools.length,
            already: allowed.length === e.tools.length,
            allowedCount: allowed.length,
            total: e.tools.length,
            registered: names.known,
            unregistered: names.unknown,
          }
        }),
      })
    }

    // ---- 诊断：她这条会话此刻真看得见什么 ----
    //
    // 为什么需要这条路由：
    //   「放行了」不等于「她手上有」。fish 算「手边有什么」用的是
    //   **agent 此刻真看得见的工具**（restrict.js 的 visibleToolsOf），
    //   不是 config.tools.allow 那一串。放行只让守卫放行、让 restrict 点得了名；
    //   模型能不能伸手，还要看她这条会话的 agent 上真挂着什么。
    //   → 这条路由把两边的真相并排摆出来。
    if (route === '/extensions/visible') {
      const { loadFishRestrict, readFishAllow } = await import('./core/fishallow.js')
      const restrict = await loadFishRestrict()
      const allow = readFishAllow()
      const sessionId = String(new URL(req.url ?? '/', 'http://x').searchParams.get('sessionId') ?? '')

      const visible = restrict?.visibleAllowTools?.(sessionId) ?? null
      const current = restrict?.currentAllowTools?.(sessionId) ?? null
      const extra = restrict?.currentAllowExtra?.() ?? null
      const state = restrict?.readRestrictState?.() ?? null

      return sendJson(res, 200, {
        ok: true,
        sessionId,
        // 白名单里写的（放行了什么）
        allow,
        // 守卫此刻额外放行的（allowExtra）
        allowExtra: extra,
        // 她这条会话真看得见的工具（null = 拿不到 agent）
        visible,
        // 白名单 ∩ 可见（她此刻真的能用的）
        current,
        // 收窄状态快照
        restrict: state,
        // 关心的那几个名字，在每一列里出现没有
        probe: ['generate_image', 'video_storyboard', 'read_image'].map((n) => ({
          name: n,
          inAllow: allow.includes(n),
          inExtra: Array.isArray(extra) ? extra.includes(n) : null,
          inVisible: Array.isArray(visible) ? visible.includes(n) : null,
          inCurrent: Array.isArray(current) ? current.includes(n) : null,
        })),
      })
    }

    // ---- 把某个工具名加进 fish 的 tools.allow ----
    if (route === '/extensions/allow') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' })
      let body = {}
      try { body = JSON.parse(await readBody(req, 64 * 1024)) } catch { /* 默认 */ }
      const tools = Array.isArray(body.tools) ? body.tools.map((x) => String(x).trim()).filter(Boolean) : []
      if (!tools.length) return sendJson(res, 400, { error: '没说要加哪个工具' })

      const { readKnownTools, writeFishAllow, refreshFish, checkNames } = await import('./core/fishallow.js')
      const known = await readKnownTools(ctx)
      // 先对名：拼错的名字会被 fish 静默剔除，用户以为放行了，她其实用不到
      const checked = checkNames(tools, known.names)
      if (checked.sure && checked.unknown.length) {
        return sendJson(res, 400, {
          ok: false,
          error: `这台机器上没有这些工具：${checked.unknown.join('、')}`,
          unknown: checked.unknown,
          known: checked.ok,
        })
      }

      const w = writeFishAllow(checked.ok)
      if (!w.ok) return sendJson(res, 500, { ok: false, error: `改 fish 配置失败：${w.error}` })
      // ⚠ 关键：写盘不等于生效。fish 没有 watcher，必须**当场换刀**。
      const refresh = await refreshFish()
      log.info(`已给 fish 放行工具：${w.added.join(', ') || '(无新增)'}；当场换刀：${refresh.ok ? `成功（${refresh.applied} 个会话）` : `没成（${refresh.why || '未知'}）`}`)
      return sendJson(res, 200, {
        ok: true,
        added: w.added,
        allow: w.next,
        // 当场生效了吗？（true = 不用重启）
        live: refresh.ok,
        liveWhy: refresh.why || '',
        applied: refresh.applied ?? 0,
        deferred: refresh.deferred ?? [],
        // 名册没拿到时说实话
        sure: checked.sure,
      })
    }

    return sendText(res, 404, '没有这一页')
  }

  /**
   * 把管理口路由注册到宿主的 webServer 上 —— **UI 能用的关键**。
   *
   * 宿主 webServer 是网页自己的源：注册了 `/dsh-fish-qq/*` 之后，
   * 网页里 `fetch('/dsh-fish-qq/state')` 打到的是宿主，不是插件自建端口，
   * 于是**同源、无跨域、不用知道端口**。
   *
   * 姿势跟官方 dsh-unlag 一样：
   *   const server = ctx.get('webServer')
   *   const dispose = server.register({ kind: 'prefix', path: ROUTE_PREFIX, handler })
   *
   * ⚠ 重复注册 (kind, path) 会抛异常（宿主把路由表当配置约定），
   *   所以注册失败只记日志、不炸插件。
   */
  function startHostRoutes(ctx, log) {
    const server = ctx?.get?.('webServer')
    if (!server || typeof server.register !== 'function') {
      log.warn('宿主没有 webServer 服务：UI 面板不可用（转发与自检仍正常）')
      return
    }
    try {
      const dispose = server.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: (req, res) => {
          markHostRoute(req)
          handleRequest(req, res).catch((err) => {
            log.error('处理请求抛错：', err?.message ?? err)
            if (!res.writableEnded) sendJson(res, 500, { error: String(err?.message ?? err) })
          })
        },
      })
      state.hostRoute = true
      state.hostDispose = typeof dispose === 'function' ? dispose : null
      log.info(`管理口已挂到宿主（同源）：${ROUTE_PREFIX}`)
    } catch (err) {
      log.warn(`挂不上宿主同源路由（${err?.message ?? err}）：UI 面板可能不可用`)
    }
  }

  // ---------- 启动 ----------

  const { config: cfg0, broken } = loadConfig()
  const log0 = ensureLogger(cfg0)
  if (broken) log0.warn('配置文件坏了，已备份并回到默认值')
  log0.info(`===== 启动 ${versionOf()} · node ${process.version} · ${process.platform}`)

  if (!cfg0.ownerQQ) log0.warn('⚠ ownerQQ 没填：群里所有人的话都会被当成群友')
  if (!cfg0.selfQQ) log0.warn('⚠ selfQQ 没填：可能把她自己发的消息再转给她')

  startServer(cfg0)
  startWs(cfg0)
  startHostRoutes(ctx, log0)
  startTiebaModule(ctx, log0)

  const sweepTimer = setInterval(() => {
    try { state.listen.sweep() } catch { /* ignore */ }
  }, 60_000)
  sweepTimer.unref?.()

  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => () => {
      try { clearInterval(sweepTimer) } catch { /* ignore */ }
      try { state.ws?.close() } catch { /* ignore */ }
      try { state.hostDispose?.() } catch { /* ignore */ }
      try { state.tiebaDispose?.() } catch { /* ignore */ }
      try { state.tieba?.dispose() } catch { /* ignore */ }
      state.tiebaDispose = null
      state.hostDispose = null
      state.hostRoute = false
      stopServer('插件卸载')
      log0.info('已停止')
    })
  }
}

// ---------- 小工具 ----------

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** QQ 号打码，日志与 /state 里别露全。 */
export function maskQQ(qq) {
  const s = String(qq ?? '')
  if (s.length <= 4) return '****'
  return `${s.slice(0, 2)}****${s.slice(-2)}`
}

let cachedVersion = ''
let cachedVersionAt = 0
function versionOf() {
  // ⚠ 不要用 require('../package.json')：Node 会缓存 JSON 模块，
  //   改了 package.json 的 version 之后仍读到旧值（实测改了 0.3.0 还报 0.2.0）。
  //   直接读文件，并且 2 秒内复用结果（免得每次 /state 都碰盘）。
  const now = Date.now()
  if (cachedVersion && now - cachedVersionAt < 2000) return cachedVersion
  try {
    const p = join(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '..', 'package.json')
    cachedVersion = JSON.parse(readFileSync(p, 'utf8')).version ?? '0.0.0'
    cachedVersionAt = now
  } catch {
    cachedVersion = '0.0.0'
  }
  return cachedVersion
}
