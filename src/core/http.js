/**
 * http.js —— 极简 HTTP 工具
 *
 * 只做三件事：读 body（带大小上限）、回 JSON、回纯文本。
 * 不引第三方库（和 dsh-fish 一样的零依赖原则）。
 */

/**
 * 读请求体。
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [limit]
 * @returns {Promise<string>}
 */
export function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * 回 JSON。
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {any} body
 */
export function sendJson(res, status, body) {
  if (res.writableEnded) return
  let text
  try { text = JSON.stringify(body) } catch { text = '{"error":"unserializable"}' }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}

/**
 * 回纯文本。
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string} text
 */
export function sendText(res, status, text) {
  if (res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(String(text))
}

/**
 * 标记「这个请求是从宿主 webServer 转发过来的」。
 *
 * 宿主路由是**同源**的，浏览器对同源 POST 也会带 Origin 头，
 * 而 browserGuard 一律挡带 Origin 的请求 —— 那是给「自建端口」用的防跨站闸，
 * 对同源请求是误伤。所以这里显式打标记，把两类请求分开判。
 */
const HOST_ROUTE = Symbol.for('dsh-fish-qq-tiebabridge.hostRoute')

/**
 * 给请求打上「宿主同源路由」标记。
 * @param {import('node:http').IncomingMessage} req
 * @returns {import('node:http').IncomingMessage}
 */
export function markHostRoute(req) {
  if (req && typeof req === 'object') {
    try { req[HOST_ROUTE] = true } catch { /* ignore */ }
  }
  return req
}

/**
 * 这个请求是不是从宿主 webServer 转过来的。
 * @param {import('node:http').IncomingMessage} req
 * @returns {boolean}
 */
export function isHostRoute(req) {
  return Boolean(req && typeof req === 'object' && req[HOST_ROUTE])
}

/**
 * 同源校验：Origin 的 host 必须等于请求的 Host。
 *
 * 宿主路由是同源的，但**别的网站**也能 fetch 这个地址（只是读不到响应）。
 * POST /config 能改配置，所以这里必须挡住跨站来源。
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {boolean}
 */
export function sameOriginOk(req) {
  const origin = req.headers?.['origin']
  if (!origin) return true
  try {
    const o = new URL(String(origin))
    const host = String(req.headers?.['host'] ?? '').toLowerCase()
    if (!host) return false
    return o.host.toLowerCase() === host
  } catch {
    return false
  }
}

/**
 * 判断这个请求是不是浏览器发来的。
 *
 * 和 dsh-fish 的桥同一个判据：带 Origin 头的一律当浏览器，
 * Sec-Fetch-Site 是 cross-site / same-site 也拒。
 * 目的不是「防攻击」（绑 127.0.0.1 已经挡了外网），
 * 而是不让随便一个网页 fetch 到这个端口、以他的名义说话。
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {{ blocked: boolean, why: string }}
 */
export function browserGuard(req) {
  // 宿主同源路由另有一套判据（sameOriginOk），这里放行
  if (isHostRoute(req)) return { blocked: false, why: '' }
  const origin = req.headers['origin']
  if (origin) return { blocked: true, why: `带 Origin 头（${origin}）` }
  const site = String(req.headers['sec-fetch-site'] ?? '').toLowerCase()
  if (site === 'cross-site' || site === 'same-site') {
    return { blocked: true, why: `Sec-Fetch-Site=${site}` }
  }
  return { blocked: false, why: '' }
}

/**
 * 校验 Host 头，挡 DNS rebinding。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} port
 * @returns {boolean}
 */
export function hostOk(req, port) {
  const h = String(req.headers['host'] ?? '').toLowerCase()
  // 有的实现不带端口（默认端口），两种都认
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `127.0.0.1` || h === `localhost`
}

/**
 * 带超时的 fetch，返回解析后的 JSON。
 *
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string,string>, body?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, json: any, text: string, error?: string }>}
 */
export async function fetchJson(url, opts = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = 30_000 } = opts
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const init = { method, headers: { ...headers }, signal: ac.signal }
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body)
      if (!init.headers['content-type']) init.headers['content-type'] = 'application/json'
    }
    const res = await fetch(url, init)
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON 就留 null */ }
    return { ok: res.ok, status: res.status, json, text }
  } catch (err) {
    const aborted = err?.name === 'AbortError'
    return {
      ok: false,
      status: 0,
      json: null,
      text: '',
      error: aborted ? `超时（${timeoutMs}ms）` : String(err?.message ?? err),
    }
  } finally {
    clearTimeout(timer)
  }
}
