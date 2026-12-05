/**
 * ws.js —— OneBot v11 正向 WebSocket 客户端
 *
 * ## 为什么要 WS 而不是 HTTP
 *
 * NapCat 的默认配置只开 WebSocket Server（3001），没开 HTTP Server。
 * WS 有几个好处：
 *   - 不用在 NapCat 里加端口、不用配 token 白名单
 *   - 事件（收消息）和动作（发消息）走同一条连接，一个连接全包
 *   - NapCat 重启后自动重连
 *
 * ## 协议
 *
 * 事件（服务端 → 客户端）：{ time, self_id, post_type, ... }
 * 动作（客户端 → 服务端）：{ action: 'send_group_msg', params: {...}, echo: 'id' }
 * 动作响应：{ status: 'ok', retcode: 0, data: {...}, echo: 'id' }
 *
 * 靠 echo 把响应和请求对上。
 *
 * ## 为什么自己实现重连
 *
 * 浏览器的 WebSocket 不会自己重连。NapCat 一重启（或 QQ 掉线重登），
 * 不重连的话插件就静默失联——用户看到的是「她不回话」，日志里什么都没有。
 */

const RECONNECT_BASE_MS = 1000
const RECONNECT_MAX_MS = 30_000

/**
 * @param {{
 *   url: string,
 *   token?: string,
 *   log?: any,
 *   onEvent: (event: any) => void,
 *   onStateChange?: (state: { connected: boolean, since: number, error: string }) => void,
 * }} opts
 */
export function createOneBotWs(opts) {
  const { url, token = '', log, onEvent, onStateChange } = opts

  /** @type {WebSocket | null} */
  let ws = null
  /** echo → { resolve, reject, timer } */
  const pending = new Map()
  let echoSeq = 0
  let closedByUs = false
  let reconnectDelay = RECONNECT_BASE_MS
  let reconnectTimer = null
  let connectedAt = 0
  let lastError = ''

  function state(connected) {
    onStateChange?.({ connected, since: connectedAt, error: lastError })
  }

  function connect() {
    if (closedByUs) return
    try {
      // Node 的 WebSocket 支持 headers（浏览器的不支持）
      const init = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
      ws = init ? new WebSocket(url, init) : new WebSocket(url)
    } catch (err) {
      lastError = String(err?.message ?? err)
      log?.error?.(`WebSocket 建不起来：${lastError}`)
      scheduleReconnect()
      return
    }

    ws.addEventListener('open', () => {
      connectedAt = Date.now()
      reconnectDelay = RECONNECT_BASE_MS
      lastError = ''
      log?.info?.(`已连上 OneBot：${url}`)
      state(true)
    })

    ws.addEventListener('message', (ev) => {
      let j = null
      try { j = JSON.parse(String(ev.data)) } catch {
        log?.warn?.('收到非 JSON 帧，丢掉')
        return
      }
      // 动作响应（有 echo）
      if (j.echo !== undefined && j.echo !== '') {
        const p = pending.get(String(j.echo))
        if (p) {
          pending.delete(String(j.echo))
          clearTimeout(p.timer)
          const good = j.status === 'ok' || j.retcode === 0
          if (good) p.resolve({ ok: true, data: j.data ?? null, error: '' })
          else p.resolve({
            ok: false,
            data: j.data ?? null,
            error: `retcode=${j.retcode ?? '?'} ${j.message ?? j.wording ?? ''}`.trim(),
          })
        }
        return
      }
      // 事件
      try { onEvent(j) } catch (err) {
        log?.error?.(`处理事件抛错：${err?.message ?? err}`)
      }
    })

    ws.addEventListener('error', (e) => {
      // Node 的 error 事件内容很少，别指望它给有用信息
      lastError = String(e?.error?.message ?? e?.message ?? '连接错误')
      log?.warn?.(`OneBot 连接错误：${lastError}`)
    })

    ws.addEventListener('close', (ev) => {
      ws = null
      state(false)
      if (closedByUs) return
      log?.warn?.(`OneBot 连接断了（code=${ev?.code ?? '?'}），${Math.round(reconnectDelay / 1000)} 秒后重连`)
      // 把所有在等的动作判失败，别让调用方永远挂着
      for (const [, p] of pending) {
        clearTimeout(p.timer)
        p.resolve({ ok: false, data: null, error: '连接断了' })
      }
      pending.clear()
      scheduleReconnect()
    })
  }

  function scheduleReconnect() {
    if (closedByUs) return
    if (reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      // 指数退避，封顶 30 秒：NapCat 重启期间不要疯狂重试
      reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS)
      connect()
    }, reconnectDelay)
    reconnectTimer.unref?.()
  }

  /**
   * 发一个动作。
   * @param {string} action
   * @param {any} [params]
   * @param {number} [timeoutMs]
   * @returns {Promise<{ ok: boolean, data: any, error: string }>}
   */
  function call(action, params = {}, timeoutMs = 30_000) {
    return new Promise((resolve) => {
      if (!ws || ws.readyState !== 1) {
        resolve({ ok: false, data: null, error: 'OneBot 没连上' })
        return
      }
      const echo = `e${++echoSeq}`
      const timer = setTimeout(() => {
        pending.delete(echo)
        resolve({ ok: false, data: null, error: `动作超时（${timeoutMs}ms）` })
      }, timeoutMs)
      timer.unref?.()
      pending.set(echo, { resolve, timer })
      try {
        ws.send(JSON.stringify({ action, params, echo }))
      } catch (err) {
        pending.delete(echo)
        clearTimeout(timer)
        resolve({ ok: false, data: null, error: String(err?.message ?? err) })
      }
    })
  }

  function isConnected() {
    return Boolean(ws && ws.readyState === 1)
  }

  function close() {
    closedByUs = true
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    try { ws?.close() } catch { /* ignore */ }
    ws = null
    for (const [, p] of pending) { clearTimeout(p.timer); p.resolve({ ok: false, data: null, error: '已关闭' }) }
    pending.clear()
  }

  connect()

  return { call, isConnected, close, get connectedAt() { return connectedAt } }
}
