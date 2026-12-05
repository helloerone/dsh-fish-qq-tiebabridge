/**
 * say.js —— 调 dsh-fish 的 /say
 *
 * ## 为什么是同步调用
 *
 * 实测（2026-12-02）：POST /say 会**阻塞到这一轮结束**再返回，
 * 响应体里直接带 `herReply`，等了约 9 秒。所以一次 HTTP 往返就能拿到回复，
 * 不需要轮询、不需要会话 id、不需要碰 DSH 进程。
 *
 * ## 为什么不用宿主的 /dsh-fish/say
 *
 * 那条挂在宿主的 webServer 上，每条路由都过 `connection.requestRejection()`，
 * 要求一枚用本次启动 secret 签名的 cookie。外部进程拿不到那个 secret，
 * 所以一律 401。必须走 fish 自己起的本机投递口（config.bridge.port）。
 */

import { requestJson } from '../core/httpclient.js'

/**
 * @typedef {Object} SayResult
 * @property {boolean} ok
 * @property {string} reply       她的回话（纯文本）
 * @property {string} sessionId   这一轮落在哪条会话（排障用）
 * @property {string} scene
 * @property {string} error
 * @property {number} ms          耗时
 */

/**
 * 把一条消息递给 fish，拿回她的回复。
 *
 * @param {any} body       已经映射好的 /say body（见 fish/fields.js）
 * @param {{ host: string, port: number, timeoutMs?: number, log?: any }} opts
 * @returns {Promise<SayResult>}
 */
export async function sayToFish(body, opts) {
  const { host = '127.0.0.1', port, timeoutMs = 180_000, log } = opts
  const t0 = Date.now()
  const url = `http://${host}:${port}/say`

  const r = await requestJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    timeoutMs,
  })

  const ms = Date.now() - t0

  if (!r.ok) {
    // fish 的桥口会回 { ok:false, error } 或直接 4xx
    const detail = r.json?.error ?? r.error ?? (r.text || '').slice(0, 200) ?? `HTTP ${r.status}`
    log?.warn?.(`/say 失败：${detail}`, { status: r.status, ms })
    return {
      ok: false,
      reply: '',
      sessionId: '',
      scene: '',
      error: String(detail),
      ms,
    }
  }

  const j = r.json ?? {}
  const reply = String(j.herReply ?? '').trim()
  if (!reply) {
    // 没回话不算错：她可能选择不说（proactive-silent 那条路）
    log?.info?.(`/say 通了但她没说话（scene=${j.scene ?? '?'}，${ms}ms）`)
  }

  return {
    ok: true,
    reply,
    sessionId: String(j.sessionId ?? ''),
    scene: String(j.scene ?? ''),
    error: '',
    ms,
  }
}

/**
 * 探活：fish 的桥口开没开。
 *
 * @param {{ host: string, port: number, timeoutMs?: number }} opts
 * @returns {Promise<{ ok: boolean, detail: string, json?: any }>}
 */
export async function fishWhoami(opts) {
  const { host = '127.0.0.1', port, timeoutMs = 5000 } = opts
  const r = await requestJson(`http://${host}:${port}/whoami`, { timeoutMs })
  if (!r.ok) {
    return {
      ok: false,
      detail: r.error ?? `HTTP ${r.status}：fish 的桥接投递口没开？检查 fish 设置页「桥接投递口 → 端口」`,
    }
  }
  const j = r.json ?? {}
  if (j.plugin !== 'dsh-fish') {
    return { ok: false, detail: `端口 ${port} 上不是 dsh-fish（回的是 ${j.plugin ?? '未知'}）`, json: j }
  }
  return { ok: true, detail: `fish ${j.version ?? ''} · 会话 ${j.sessionId ?? '(无)'}`, json: j }
}
