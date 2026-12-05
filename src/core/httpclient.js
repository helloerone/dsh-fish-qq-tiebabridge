/**
 * httpclient.js —— 用 node:http 发请求（不用 fetch）
 *
 * ## 为什么不用 fetch
 *
 * Node 24 的 `fetch`（undici）有一份**禁止端口列表**（bad port），
 * 出于 SSRF 防护，它拒绝连 1、7、9、11… 这些端口，报 `fetch failed`（cause: bad port）。
 *
 * 实测（2026-12-03）：
 *   - `fetch('http://127.0.0.1:1/whoami')` → fetch failed / bad port
 *   - `http.request({port:1})`           → HTTP 200 ✓
 *
 * 而 fish 的桥接口恰好可能开在 1 号端口（本机历史遗留）。
 * 所以这里改用 `node:http`，不受那份列表限制。
 *
 * ## 另外的好处
 *
 * - 不依赖全局 fetch，规避不同 Node 版本的差异
 * - 超时、headers 控制更直接
 */

import http from 'node:http'
import https from 'node:https'
import { URL } from 'node:url'

/**
 * 发一个 JSON 请求。
 *
 * @param {string} url
 * @param {{
 *   method?: string,
 *   headers?: Record<string,string>,
 *   body?: any,
 *   timeoutMs?: number,
 * }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, json: any, text: string, error?: string }>}
 */
export function requestJson(url, opts = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = 30_000 } = opts

  return new Promise((resolve) => {
    let u
    try {
      u = new URL(url)
    } catch (err) {
      resolve({ ok: false, status: 0, json: null, text: '', error: `URL 不合法：${err?.message ?? err}` })
      return
    }

    const isHttps = u.protocol === 'https:'
    const lib = isHttps ? https : http

    /** @type {Buffer | null} */
    let payload = null
    const h = { ...headers }
    if (body !== undefined) {
      payload = Buffer.isBuffer(body)
        ? body
        : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
      if (!h['content-type'] && !h['Content-Type']) {
        h['content-type'] = 'application/json; charset=utf-8'
      }
      h['content-length'] = String(payload.length)
    }

    /** @type {import('node:http').ClientRequest} */
    let req
    try {
      req = lib.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers: h,
        timeout: timeoutMs,
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json = null
          try { json = JSON.parse(text) } catch { /* 非 JSON，留 null */ }
          const status = res.statusCode ?? 0
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json,
            text,
          })
        })
        res.on('error', (err) => {
          resolve({ ok: false, status: 0, json: null, text: '', error: String(err?.message ?? err) })
        })
      })
    } catch (err) {
      resolve({ ok: false, status: 0, json: null, text: '', error: String(err?.message ?? err) })
      return
    }

    req.on('timeout', () => {
      req.destroy()
      resolve({ ok: false, status: 0, json: null, text: '', error: `超时（${timeoutMs}ms）` })
    })
    req.on('error', (err) => {
      resolve({ ok: false, status: 0, json: null, text: '', error: String(err?.message ?? err) })
    })

    if (payload) req.write(payload)
    req.end()
  })
}

/**
 * 下载二进制（图片 / 音频 / 视频）。
 *
 * @param {string} url
 * @param {{ timeoutMs?: number, maxBytes?: number, headers?: Record<string,string> }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, buf: Buffer | null, contentType: string, error?: string }>}
 */
export function requestBinary(url, opts = {}) {
  const { timeoutMs = 60_000, maxBytes = 128 * 1024 * 1024, headers = {} } = opts

  return new Promise((resolve) => {
    let u
    try {
      u = new URL(url)
    } catch (err) {
      resolve({ ok: false, status: 0, buf: null, contentType: '', error: `URL 不合法：${err?.message ?? err}` })
      return
    }
    const isHttps = u.protocol === 'https:'
    const lib = isHttps ? https : http

    const req = lib.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; dsh-fish-qq-tiebabridge)', ...headers },
      timeout: timeoutMs,
    }, (res) => {
      // 跟随一次重定向（QQ 图床常见）
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        resolve(requestBinary(new URL(res.headers.location, u).href, opts))
        return
      }
      const chunks = []
      let size = 0
      res.on('data', (c) => {
        size += c.length
        if (size > maxBytes) {
          req.destroy()
          resolve({ ok: false, status, buf: null, contentType: '', error: `超过大小上限（${Math.round(maxBytes / 1024 / 1024)}MB）` })
          return
        }
        chunks.push(c)
      })
      res.on('end', () => {
        resolve({
          ok: status >= 200 && status < 300,
          status,
          buf: Buffer.concat(chunks),
          contentType: String(res.headers['content-type'] ?? ''),
        })
      })
      res.on('error', (err) => {
        resolve({ ok: false, status, buf: null, contentType: '', error: String(err?.message ?? err) })
      })
    })

    req.on('timeout', () => {
      req.destroy()
      resolve({ ok: false, status: 0, buf: null, contentType: '', error: `超时（${timeoutMs}ms）` })
    })
    req.on('error', (err) => {
      resolve({ ok: false, status: 0, buf: null, contentType: '', error: String(err?.message ?? err) })
    })
    req.end()
  })
}
