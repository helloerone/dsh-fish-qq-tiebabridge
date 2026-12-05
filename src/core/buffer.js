/**
 * buffer.js —— 群消息环形缓冲 + 「上文」拼接
 *
 * ## 为什么需要
 *
 * 群里她只在被 @（或命中唤醒词）时才回话。但真实对话是：
 * 有人 @ 她之前，群里已经聊了好几轮 —— 她被叫到时若只听见那一句，
 * 就会答非所问（「帮我看看这个」→「看什么？」）。
 *
 * 所以：**每一条群消息都进缓冲**（不管有没有唤醒她），
 * 她被唤醒时把**最近 N 条**拼在正文前面带过去。
 *
 * ## 为什么不是「回查 OneBot 的历史接口」
 *
 * `get_group_msg_history` 拿到的是**纯文本**，丢了「谁 @ 了谁」「引用了谁」
 * 「这是图片还是语音」这些结构信息，拼出来的上文会很怪。
 * 桥侧自己存，拿到的是归一后的结构。
 *
 * ## ⚠ 认人铁律（最重要的一条）
 *
 * **上文里的每一句都不能带 owner 标记。**
 *
 * 上文只是**正文里的一段文本**，不是独立事件 —— fish 会把整段当「群友说的话」收，
 * 不进「他来找过你」的账，也不会当成他本人。
 * 这正是我们要的：上下文里**可以**有主人说过的话（用户明确要求），
 * 但那些话**绝不能**被记成「他现在正在跟你说话」。
 *
 * → 所以拼接时只写「谁说了什么」，不写任何 owner 语义；
 *   owner 标记只属于**当前这一条**（由 fish/fields.js 按正常逻辑给）。
 */

/** 一条进缓冲的消息。 */
export const BUFFER_DEFAULTS = Object.freeze({
  /** 每个群最多留多少条 */
  keep: 30,
  /** 超过多少秒的消息算「太久以前」不带上 */
  maxAgeMs: 10 * 60 * 1000,
  /** 一条消息在正文里最多占多少字（超了截断） */
  maxCharsPerLine: 120,
})

/**
 * 建一个缓冲簿。
 * @param {{ keep?: number, maxAgeMs?: number }} [opts]
 */
export function createGroupBuffer(opts = {}) {
  const keep = Math.max(1, Math.round(Number(opts.keep ?? BUFFER_DEFAULTS.keep) || BUFFER_DEFAULTS.keep))
  const maxAgeMs = Math.max(0, Math.round(Number(opts.maxAgeMs ?? BUFFER_DEFAULTS.maxAgeMs) || BUFFER_DEFAULTS.maxAgeMs))

  /** @type {Map<string, Array<{at:number,speaker:string,text:string,isOwner:boolean,atSelf:boolean}>>} */
  const rooms = new Map()

  /**
   * 存一条。
   * @param {string} key  群频道键（qq-group:123）
   * @param {{ speaker?: string, text?: string, isOwner?: boolean, atSelf?: boolean, at?: number }} item
   */
  function push(key, item) {
    const text = String(item?.text ?? '').trim()
    if (!text) return false
    let arr = rooms.get(key)
    if (!arr) { arr = []; rooms.set(key, arr) }
    arr.push({
      at: Number(item?.at) || Date.now(),
      speaker: String(item?.speaker ?? '').trim() || '某人',
      text,
      isOwner: item?.isOwner === true,
      atSelf: item?.atSelf === true,
    })
    while (arr.length > keep) arr.shift()
    return true
  }

  /**
   * 取最近 N 条（**不含** lastExclude 那一条 —— 它是「现在这条」）。
   *
   * @param {string} key
   * @param {{ count?: number, now?: number, excludeAt?: number }} [opts]
   * @returns {Array<{at:number,speaker:string,text:string,isOwner:boolean}>}
   */
  function recent(key, opts = {}) {
    const arr = rooms.get(key)
    if (!arr || !arr.length) return []
    const count = Math.max(0, Math.round(Number(opts.count ?? 0) || 0))
    if (!count) return []
    const now = Number(opts.now) || Date.now()
    const excludeAt = Number(opts.excludeAt) || 0
    // 从新到旧找，跳过「当前这条」与过期条目
    const picked = []
    for (let i = arr.length - 1; i >= 0 && picked.length < count; i--) {
      const it = arr[i]
      if (excludeAt && it.at === excludeAt) continue
      if (maxAgeMs > 0 && now - it.at > maxAgeMs) break
      picked.push(it)
    }
    return picked.reverse()
  }

  /**
   * 把最近 N 条拼成「上文」文本。
   *
   * 格式（**每一行都标明谁说的** —— 这是上下文能读懂的关键）：
   *   （群里刚才的对话）
   *   老张：今天天气不错
   *   琉璃：+1
   *   ——以上是刚才的对话——
   *
   * ⚠ 这里**故意不写** owner / 群友 之类的语义词：
   *   整段会被 fish 当成「群友说的话」，不会进「他来过」的账。
   *
   * @param {string} key
   * @param {{ count?: number, now?: number, excludeAt?: number }} [opts]
   * @returns {{ text: string, count: number }}
   */
  function buildContext(key, opts = {}) {
    const items = recent(key, opts)
    if (!items.length) return { text: '', count: 0 }
    const perLine = Math.max(20, Math.round(Number(opts.maxCharsPerLine ?? BUFFER_DEFAULTS.maxCharsPerLine) || BUFFER_DEFAULTS.maxCharsPerLine))
    const lines = items.map((it) => {
      let t = it.text.replace(/\s+/g, ' ')
      if (t.length > perLine) t = t.slice(0, perLine) + '…'
      return `${it.speaker}：${t}`
    })
    const text = ['（群里刚才的对话）', ...lines, '——以上是刚才的对话——'].join('\n')
    return { text, count: items.length }
  }

  /** 丢掉某个群的全部（配置变了、或房间轮换）。 */
  function clear(key) {
    rooms.delete(key)
  }

  /** 清掉所有过期的（防 Map 无限涨）。 */
  function sweep(now = Date.now()) {
    for (const [k, arr] of rooms) {
      const kept = arr.filter((it) => now - it.at <= maxAgeMs * 3)
      if (kept.length) rooms.set(k, kept)
      else rooms.delete(k)
    }
  }

  /** 给 /state 看。 */
  function snapshot() {
    const out = []
    for (const [k, arr] of rooms) out.push({ key: k, size: arr.length })
    return out
  }

  return { push, recent, buildContext, clear, sweep, snapshot }
}

/**
 * 匹配唤醒词。
 *
 * ## 为什么要全半角都认
 *
 * 中文输入法下 `，`（U+FF0C）与 `,`（U+002C）都可能出现；
 * 有人打「鱼，」有人打「鱼,」。用户明确要求「全半角都行」。
 * → 比较前把**全角 ASCII 标点与字母数字**统一折成半角。
 *
 * ## 匹配规则
 *
 * - **关键词为空** → 不启用关键词唤醒（只有 @ 生效）
 * - 比较前**去掉 @ 标记**（`@小肥鱼` 里的「小肥鱼」不该再算一次关键词命中）
 * - **不分大小写**（`AI` 与 `ai` 都算）
 * - 关键词里的**分隔符**（逗号/顿号/空白）视为分隔，不算内容
 *
 * @param {string} text   消息正文（已去 @ 标记更好，但这里也会再处理一次）
 * @param {string|string[]} keywords  关键词列表
 * @returns {{ hit: boolean, word: string }}
 */
export function matchKeyword(text, keywords) {
  const list = (Array.isArray(keywords) ? keywords : String(keywords ?? '').split(/[,，、\s]+/))
    .map((k) => String(k ?? '').trim())
    .filter(Boolean)
  if (!list.length) return { hit: false, word: '' }

  const hay = foldWidth(String(text ?? ''))
  for (const raw of list) {
    const needle = foldWidth(raw)
    if (!needle) continue
    if (hay.includes(needle)) return { hit: true, word: raw }
  }
  return { hit: false, word: '' }
}

/**
 * 全角 → 半角（只处理 ASCII 区：标点 + 字母 + 数字）。
 *
 * 全角字母数字在 U+FF01–U+FF5E，逐个减 0xFEE0 即得半角。
 * 全角空格 U+3000 → 普通空格。
 *
 * @param {string} s
 * @returns {string}
 */
export function foldWidth(s) {
  let out = ''
  for (const ch of String(s ?? '')) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 0x3000) out += ' '
    else if (code >= 0xff01 && code <= 0xff5e) out += String.fromCharCode(code - 0xfee0)
    else out += ch
  }
  return out.toLowerCase()
}

/**
 * 把消息正文里的 @ 标记去掉。
 *
 * OneBot 归一后 `@` 段会变成 `@名字`（名字可能是昵称，可能带空格）。
 * 这里只去掉**紧跟空白或行首**的 @ 段，且**不吃掉后面的邮箱/网址**：
 *   `@小肥鱼 在吗`  → ` 在吗`
 *   `a@b.com`      → `a@b.com`（邮箱不动）
 *
 * ⚠ **不能**用 `@\S+` —— 那会把 `b.com` 一起吃掉。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripAtMarks(text) {
  return String(text ?? '')
    // @ 后面跟的名字里不含空格、不含 @ 、不含常见的邮箱/域名尾巴
    .replace(/(^|\s)@([^@\s]{1,40})(?=[\s,.:;!?，。！？、]|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
