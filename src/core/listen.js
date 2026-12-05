/**
 * listen.js —— 被 @ 之后「接着听几句」
 *
 * ## 为什么需要
 *
 * 群里默认只在被 @ 时才转发。但真实对话是：有人 @ 她问一句，
 * 然后接着说正题——那几句没有 @，却正是她该听见的。
 *
 * 这个行为 fish 的 AGENTS.md 里也写了（它指的是桥该做的事）：
 *   > 被点名之后会接着听几句 …… 接够条数或者过了时间就自己停，退回「只听点名」
 *
 * ## 规则（照 fish README 的默认值）
 *
 *   - 被 @ → 开一个「接听窗口」：同一个群，接下来 N 条 / M 秒内的普通消息也转
 *   - 接听期间进来的话**不算点名**，不会把条数又加回去
 *   - 状态**每个群各记一份**：A 群在接听不影响 B 群
 *   - N=0 表示关掉这个功能
 *   - 超时或接够条数，窗口自动关
 */

export const LISTEN_DEFAULTS = Object.freeze({
  /** 接够几条就停 */
  after: 5,
  /** 最多接多少秒 */
  seconds: 120,
})

/**
 * 接听窗口簿。
 * @returns 一个可复用的实例（插件生命周期内一个就够）
 */
export function createListenBook() {
  /** @type {Map<string, { until: number, left: number, openedAt: number }>} */
  const rooms = new Map()

  /**
   * 有人 @ 她了：开窗。
   * @param {string} key  群频道键（如 qq-group:123）
   * @param {{ after?: number, seconds?: number }} [opts]
   */
  function open(key, opts = {}) {
    const after = Math.max(0, Math.round(Number(opts.after ?? LISTEN_DEFAULTS.after)))
    const seconds = Math.max(0, Math.round(Number(opts.seconds ?? LISTEN_DEFAULTS.seconds)))
    if (after <= 0 || seconds <= 0) {
      rooms.delete(key)
      return { opened: false, why: '接听功能关着（条数或秒数为 0）' }
    }
    rooms.set(key, {
      until: Date.now() + seconds * 1000,
      left: after,
      openedAt: Date.now(),
    })
    return { opened: true, after, seconds }
  }

  /**
   * 这条非 @ 的群消息，能不能因为「还在接听」而转发？
   *
   * 注意：**调用会消耗一次配额**——所以在调用方那边，必须只在
   * 真的要转发时才用 `has()` + `consume()`，别拿它做纯查询。
   *
   * @param {string} key
   * @returns {{ open: boolean, left: number, why: string }}
   */
  function peek(key) {
    const r = rooms.get(key)
    if (!r) return { open: false, left: 0, why: '没有开着的接听窗口' }
    if (Date.now() > r.until) {
      rooms.delete(key)
      return { open: false, left: 0, why: '接听窗口已超时' }
    }
    if (r.left <= 0) {
      rooms.delete(key)
      return { open: false, left: 0, why: '接听条数已用完' }
    }
    return { open: true, left: r.left, why: '接听中' }
  }

  /**
   * 消耗一次配额。转发成功（或决定转发）之后调。
   * @param {string} key
   */
  function consume(key) {
    const r = rooms.get(key)
    if (!r) return
    r.left -= 1
    if (r.left <= 0) rooms.delete(key)
  }

  /** 关窗（比如群里出现明显结束话题的信号，或配置变了）。 */
  function close(key) {
    rooms.delete(key)
  }

  /** 清理过期窗口，防止 Map 无限涨。 */
  function sweep() {
    const now = Date.now()
    for (const [k, r] of rooms) {
      if (now > r.until || r.left <= 0) rooms.delete(k)
    }
  }

  /** 给 /state 看。 */
  function snapshot() {
    sweep()
    const out = []
    const now = Date.now()
    for (const [k, r] of rooms) {
      out.push({ key: k, left: r.left, secondsLeft: Math.max(0, Math.round((r.until - now) / 1000)) })
    }
    return out
  }

  return { open, peek, consume, close, sweep, snapshot }
}
