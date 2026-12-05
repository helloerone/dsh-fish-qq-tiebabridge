/**
 * config.js —— 配置读写
 *
 * 三个原则：
 *   1. 每次读都从磁盘读（不做内存缓存）：改完不用重启 DSH 就生效，
 *      和 dsh-fish 自己的 loadConfig 一个脾气。
 *   2. 缺字段用默认值补，坏文件不静默吞：备份成 .corrupt.<时间戳> 再回默认。
 *   3. 认人相关的字段（ownerQQ / selfQQ）**不做任何猜测**：填什么用什么，
 *      空就是空——猜错会把别人的话记成他说的，污染她的记忆。
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

/** 配置文件的默认位置：和别的桥一样放在 DSH 家目录，不藏在插件目录里。 */
export function defaultConfigPath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'fish-qq-bridge-config.json')
}

/**
 * 默认配置。
 *
 * ⚠ 安全默认：enabled=false、groups.allow=[]。
 *   装好之后什么都不做，必须人显式打开。
 */
export const DEFAULTS = Object.freeze({
  // ---- 总开关 ----
  enabled: false,

  // ---- OneBot 那边 ----
  /** HTTP API 地址（NapCat 开了 httpServers 才用；默认走 WS） */
  onebotApi: 'http://127.0.0.1:3000',
  onebotToken: '',
  /** OneBot v11 正向 WebSocket 地址。NapCat 默认就开这个（3001）。 */
  onebotWs: 'ws://127.0.0.1:3001',
  /** WS 连接用的 token（NapCat 的 websocketServers[].token） */
  onebotWsToken: '',
  /** 收消息走 WS 还是 HTTP 上报。'ws' 推荐（不用改 NapCat 配置） */
  onebotMode: 'ws',

  // ---- 本插件监听 ----
  listenHost: '127.0.0.1',
  listenPort: 17892,

  // ---- fish 那边 ----
  fishHost: '127.0.0.1',
  fishPort: 17891,

  // ---- 认人（这两项不猜，必须人填）----
  ownerQQ: '',
  selfQQ: '',

  // ---- 群控 ----
  groups: {
    allow: [],
    requireAt: true,
    /**
     * 唤醒词（用户自己在 UI 里编辑，逗号隔开）。
     *
     * 命中任意一个就唤醒她 —— 与 @ 并列，**任一**成立即可。
     * - 全半角都认（`AI` / `ＡＩ` / `ai` 一样）
     * - 不分大小写
     * - 空数组 = 只认 @
     */
    keywords: [],
    /**
     * 唤醒时带多少条上文（群里刚才的对话）。
     * 0 = 不带。写进 config.json 时是**数组**，UI 编辑时是逗号隔开的字符串。
     */
    contextMessages: 5,
    /** 上文最多算多久以前的（毫秒）。超时的当没说过。 */
    contextMaxAgeMs: 600_000,
    /** 每个群在内存里留多少条消息（供取上文用）。 */
    contextKeep: 30,
    listenAfter: 5,
    listenSeconds: 120,
  },

  // ---- 私聊 ----
  private: {
    enabled: true,
    // room: 'house' 并进书房 / 'channel' 每人一间
    room: 'channel',
  },

  // ---- 行为 ----
  behavior: {
    /** fish 那边最长等多久。fish 实测 ~9 秒，留足余量。 */
    fishTimeoutMs: 180_000,
    /** 回复超长时按这个字数分段发。 */
    maxReplyChars: 1500,
    /** 单条分段之间的间隔（毫秒），防止风控。 */
    sendIntervalMs: 1200,
    /** 同一群两次转发的最小间隔，防止刷屏。 */
    minIntervalMs: 0,
    /**
     * **只演练，不真发**。
     *
     * 打开后所有出站调用（发文字、发图片）都只记日志与统计，
     * **一条都不真的发到 QQ**。测试与调试用。
     */
    dryRun: false,
    /**
     * 引用消息回查：他这条是引用了之前一句话说的，
     * 就调 OneBot 的 `get_msg` 把被引用的原文取回来，拼进正文。
     * （这是**读操作**，与 dryRun 无关。）
     */
    fetchReplied: true,
  },

  // ---- 媒体（图片 / 语音 / 视频）----
  media: {
    /** 图片：下载后转 base64 递给 fish，她能真正「看见」 */
    image: true,
    /** 语音：本地命令转写（空 = 不用本地命令） */
    speechToText: '',
    /** 语音转写的超时 */
    speechTimeoutMs: 180_000,
    /**
     * 视频：抽一帧当图片递进去。
     * 空 = 用 PATH 里的 ffmpeg。
     */
    ffmpegPath: '',
    /** 抽第几秒的帧 */
    videoFrameAt: 1,
    /** 转发媒体时临时文件存哪（相对 DSH 家目录） */
    tmpDir: 'fish-qq-bridge/media',
    /** 单张图最大 MB */
    maxImageMB: 8,
    /**
     * 出站图片：她画了图 → 发回 QQ。
     *
     * 通路（桥侧兜底）：她调 generate_image 后，图片落在
     * `~/.dsh/cache/images/files/`，index.json 里有记录（带 sessionId 与时间）。
     * 桥侧按「本轮之后新产生的、且属于她这条会话的」找图，发回群里。
     *
     * 若她没调生图、只是说了「画好了」而没真留下文件 → 桥侧发不出图，
     * **由她自己决定要不要重画一次**（用户明确要求：不要桥侧自作主张）。
     */
    outboundImage: true,
    /**
     * 出站图片的「多新才算」：只认这个时间窗内新产生的图（毫秒）。
     * 超窗的旧图不重发 —— 免得她随口一提，桥侧把半小时前的图又发一遍。
     */
    outboundImageWindowMs: 120_000,
    /** 一次回复最多发几张图。 */
    outboundImageMax: 1,
  },

  // ---- 语音识别（优先于 media.speechToText）----
  asr: {
    /** 硅基流动的 API Key。填了就走 API，不用本地模型。 */
    apiKey: '',
    model: 'FunAudioLLM/SenseVoiceSmall',
    timeoutMs: 120_000,
  },

  // ---- 贴吧素材（把你在贴吧刷到的东西递给她）----
  //
  // ⚠ 这个模块**不改她的人设**。它把帖子按 fish 的「素材契约」组装好，
  //   作为正文里的一段递进去 —— 她读到的是「一句话」，认不认是她的事。
  tieba: {
    /** 总开关。 */
    enabled: false,
    /** 要读哪些吧（跟刷贴吧插件那边一致；这里只读，不发不签到）。 */
    bars: [],
    /**
     * 来源的**显示名**（递给她时用）。
     *
     * ⚠ 契约里的 `source` 必须是稳定的标识（默认 'tieba'），
     *   但递给她的话里用中文更像人话 ——「今天你在贴吧上刷到了 3 条」
     *   比「今天你在tieba上刷到了 3 条」顺。
     */
    sourceLabel: '贴吧',
    /** 每轮递几条素材。 */
    limit: 1,
    /** 每个吧看几个帖子（挑到有高赞回复的就停）。 */
    perBar: 1,
    /**
     * 什么时候递。
     * 'every'  = 每次唤醒都递
     * 'daily'   = 每天第一次递（省事，她一天读一条就够）
     */
    cadence: 'daily',
    /**
     * 后台安静刷（照 fish 刷 B 站那套）。
     *
     * 只取数、只记账：**不叫醒、不塞正文**。
     * 刷到的进池子，她被叫住时从池子里挑一条递给她；
     * 她也可以自己调 `tieba_look` 去翻。
     */
    autoBrowse: false,
    /** 一天刷几趟。0 = 不刷。 */
    browsePerDay: 2,
    /** 每趟刷几个帖子。 */
    browsePerRound: 2,
    /** 两趟之间至少隔几分钟（别让网络抖动变成每分钟撞墙）。 */
    browseGapMin: 30,
    /**
     * 后台刷完的便条（一行）。
     *
     * 关掉就不带这句 —— 她被叫住时只看到「你刚刷到的那一条」，
     * 不会知道后台还刷了别的。
     */
    digest: true,
    /**
     * 文案模板（全部可编辑）。
     *
     * 占位符：{count} 条数、{source} 来源、{bars} 吧名、{title} 标题、
     * {key} 出处链接、{text} 原话、{meta} 赞数与楼层。
     *
     * 留空字符串 = 不要那一段。
     */
    templates: {},
  },

  /** 日志 */
  log: {
    enabled: true,
    maxBytes: 2 * 1024 * 1024,
    keep: 2,
  },
})

/** 深合并：用 defaults 的形状补 actual，保留 actual 里 defaults 没有的键。 */
function fill(defaults, actual) {
  if (Array.isArray(defaults)) {
    return Array.isArray(actual) ? actual.slice() : defaults.slice()
  }
  if (defaults && typeof defaults === 'object') {
    const out = {}
    const act = actual && typeof actual === 'object' && !Array.isArray(actual) ? actual : {}
    for (const [k, v] of Object.entries(defaults)) out[k] = fill(v, act[k])
    // 保留用户自己加的键
    for (const [k, v] of Object.entries(act)) if (!(k in out)) out[k] = v
    return out
  }
  return actual === undefined || actual === null ? defaults : actual
}

/** 夹到范围内；非数字回默认。 */
function clampNum(v, lo, hi, dflt) {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, Math.round(n)))
}

/**
 * 唤醒词归一：字符串（逗号隔开）或数组 → 干净的数组。
 *
 * 分隔符认中英文逗号、顿号、空白。**全半角都认**：
 * 用户在 UI 里打「鱼，ＡＩ」也要能拆成 ['鱼', 'ＡΙ']（比较时再折半角）。
 *
 * @param {unknown} v
 * @returns {string[]}
 */
export function normalizeKeywords(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,，、;；\s]+/)
  return [...new Set(
    raw.map((x) => String(x ?? '').trim()).filter(Boolean),
  )]
}

/**
 * 归一化：补默认 + 夹值 + 清洗。
 * @param {any} raw
 */
export function normalize(raw = {}) {
  const c = fill(DEFAULTS, raw || {})

  c.enabled = c.enabled === true
  c.listenHost = String(c.listenHost || '127.0.0.1').trim()
  c.listenPort = clampNum(c.listenPort, 1, 65535, DEFAULTS.listenPort)
  c.fishHost = String(c.fishHost || '127.0.0.1').trim()
  c.fishPort = clampNum(c.fishPort, 1, 65535, DEFAULTS.fishPort)
  c.onebotApi = String(c.onebotApi || '').trim().replace(/\/+$/, '')
  c.onebotToken = String(c.onebotToken || '').trim()
  c.onebotWs = String(c.onebotWs || '').trim()
  c.onebotWsToken = String(c.onebotWsToken || '').trim()
  c.onebotMode = c.onebotMode === 'http' ? 'http' : 'ws'

  // 认人：只清洗格式，不猜内容
  c.ownerQQ = String(c.ownerQQ ?? '').trim()
  c.selfQQ = String(c.selfQQ ?? '').trim()

  // 群白名单：去空、去重、统一成字符串
  c.groups.allow = [...new Set(
    (Array.isArray(c.groups.allow) ? c.groups.allow : [])
      .map((x) => String(x ?? '').trim())
      .filter(Boolean),
  )]
  c.groups.requireAt = c.groups.requireAt !== false
  c.groups.listenAfter = clampNum(c.groups.listenAfter, 0, 50, DEFAULTS.groups.listenAfter)
  c.groups.listenSeconds = clampNum(c.groups.listenSeconds, 0, 600, DEFAULTS.groups.listenSeconds)

  // 唤醒词：UI 那边是逗号隔开的字符串，这里统一成数组
  c.groups.keywords = normalizeKeywords(c.groups.keywords)
  c.groups.contextMessages = clampNum(c.groups.contextMessages, 0, 30, DEFAULTS.groups.contextMessages)
  c.groups.contextMaxAgeMs = clampNum(c.groups.contextMaxAgeMs, 0, 3_600_000, DEFAULTS.groups.contextMaxAgeMs)
  c.groups.contextKeep = clampNum(c.groups.contextKeep, 1, 200, DEFAULTS.groups.contextKeep)

  c.private.enabled = c.private.enabled !== false
  c.private.room = c.private.room === 'house' ? 'house' : 'channel'

  c.behavior.fishTimeoutMs = clampNum(c.behavior.fishTimeoutMs, 5_000, 600_000, DEFAULTS.behavior.fishTimeoutMs)
  c.behavior.maxReplyChars = clampNum(c.behavior.maxReplyChars, 100, 5000, DEFAULTS.behavior.maxReplyChars)
  c.behavior.sendIntervalMs = clampNum(c.behavior.sendIntervalMs, 0, 10_000, DEFAULTS.behavior.sendIntervalMs)
  c.behavior.minIntervalMs = clampNum(c.behavior.minIntervalMs, 0, 60_000, DEFAULTS.behavior.minIntervalMs)
c.behavior.dryRun = c.behavior.dryRun === true
  c.behavior.fetchReplied = c.behavior.fetchReplied !== false

  // 媒体
  c.media.image = c.media.image !== false
  c.media.speechToText = String(c.media.speechToText ?? '').trim()
  c.media.speechTimeoutMs = clampNum(c.media.speechTimeoutMs, 5_000, 600_000, DEFAULTS.media.speechTimeoutMs)
  c.media.ffmpegPath = String(c.media.ffmpegPath ?? '').trim()
  c.media.videoFrameAt = clampNum(c.media.videoFrameAt, 0, 600, DEFAULTS.media.videoFrameAt)
  c.media.tmpDir = String(c.media.tmpDir ?? DEFAULTS.media.tmpDir).trim() || DEFAULTS.media.tmpDir
  c.media.maxImageMB = clampNum(c.media.maxImageMB, 1, 20, DEFAULTS.media.maxImageMB)

  // 出站图片
  c.media.outboundImage = c.media.outboundImage !== false
  c.media.outboundImageWindowMs = clampNum(c.media.outboundImageWindowMs, 5_000, 3_600_000, DEFAULTS.media.outboundImageWindowMs)
  c.media.outboundImageMax = clampNum(c.media.outboundImageMax, 0, 5, DEFAULTS.media.outboundImageMax)

  // 语音识别
  c.asr.apiKey = String(c.asr.apiKey ?? '').trim()
  c.asr.model = String(c.asr.model ?? DEFAULTS.asr.model).trim() || DEFAULTS.asr.model
  c.asr.timeoutMs = clampNum(c.asr.timeoutMs, 5_000, 600_000, DEFAULTS.asr.timeoutMs)

  // 贴吧素材
  c.tieba.enabled = c.tieba.enabled === true
  c.tieba.bars = (Array.isArray(c.tieba.bars) ? c.tieba.bars : [])
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
  c.tieba.sourceLabel = String(c.tieba.sourceLabel ?? DEFAULTS.tieba.sourceLabel).trim() || DEFAULTS.tieba.sourceLabel
  c.tieba.limit = clampNum(c.tieba.limit, 1, 5, DEFAULTS.tieba.limit)
  c.tieba.perBar = clampNum(c.tieba.perBar, 1, 10, DEFAULTS.tieba.perBar)
  c.tieba.cadence = c.tieba.cadence === 'every' ? 'every' : 'daily'
  c.tieba.autoBrowse = c.tieba.autoBrowse === true
  c.tieba.browsePerDay = clampNum(c.tieba.browsePerDay, 0, 20, DEFAULTS.tieba.browsePerDay)
  c.tieba.browsePerRound = clampNum(c.tieba.browsePerRound, 1, 10, DEFAULTS.tieba.browsePerRound)
  c.tieba.browseGapMin = clampNum(c.tieba.browseGapMin, 5, 1440, DEFAULTS.tieba.browseGapMin)
  c.tieba.digest = c.tieba.digest !== false
  // 模板：只留字符串项（用户可能填了非字符串）
  const tpls = (c.tieba.templates && typeof c.tieba.templates === 'object') ? c.tieba.templates : {}
  const cleanTpls = {}
  for (const [k, v] of Object.entries(tpls)) {
    if (typeof v !== 'string') continue
    cleanTpls[k] = v.slice(0, 2000)
  }
  c.tieba.templates = cleanTpls

  c.log.enabled = c.log.enabled !== false
  c.log.maxBytes = clampNum(c.log.maxBytes, 64 * 1024, 64 * 1024 * 1024, DEFAULTS.log.maxBytes)
  c.log.keep = clampNum(c.log.keep, 1, 20, DEFAULTS.log.keep)

  return c
}

/**
 * 读配置。每次都读盘（与 dsh-fish 的 loadConfig 一致）。
 * @param {string} [file]
 * @returns {{ config: any, broken: boolean, file: string }}
 */
export function loadConfig(file = defaultConfigPath()) {
  let raw = null
  let broken = false
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      // 坏文件留证据再回默认，不静默
      broken = true
      try { renameSync(file, `${file}.corrupt.${Date.now()}`) } catch { /* 挪不动就随它 */ }
    }
  }
  return { config: normalize(raw ?? {}), broken, file }
}

/**
 * 写配置（原子写：先写 .tmp 再改名）。
 * @param {any} patch
 * @param {string} [file]
 */
export function saveConfig(patch, file = defaultConfigPath()) {
  const { config: cur } = loadConfig(file)
  const next = normalize(merge(cur, patch))
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  renameSync(tmp, file)
  return next
}

/** 深合并（patch 覆盖 base）。 */
export function merge(base, patch) {
  if (patch === undefined) return base
  if (patch === null) return null
  if (Array.isArray(patch)) return patch.slice()
  if (typeof patch !== 'object') return patch
  const out = (base && typeof base === 'object' && !Array.isArray(base)) ? { ...base } : {}
  for (const [k, v] of Object.entries(patch)) out[k] = merge(out[k], v)
  return out
}

/** 配置是否存在（设置页用来显示「还没配过」）。 */
export function configExists(file = defaultConfigPath()) {
  return existsSync(file)
}
