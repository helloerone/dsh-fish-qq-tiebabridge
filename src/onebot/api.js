/**
 * api.js —— 调 OneBot v11 的 HTTP API
 *
 * OneBot v11 的 HTTP API 是「一个基础地址 + 动作名」的形式：
 *   POST http://127.0.0.1:3000/send_group_msg
 *   POST http://127.0.0.1:3000/send_private_msg
 *   带 tokne 时：Authorization: Bearer <token>
 *
 * 返回统一是 { status: 'ok'|'failed', retcode: 0, data: {...}, msg: '...' }
 *
 * 只用两个动作：发群消息、发私聊。别的（撤回、表情、戳一戳）先不做 ——
 * 少一个动作就少一处兼容问题。
 */

import { fetchJson } from '../core/http.js'

/**
 * @typedef {{ ok: boolean, data: any, error: string }} ApiResult
 */

/**
 * 调一个 OneBot 动作。
 *
 * @param {string} base     形如 http://127.0.0.1:3000
 * @param {string} action   send_group_msg / send_private_msg / get_login_info …
 * @param {any} params
 * @param {{ token?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<ApiResult>}
 */
export async function callAction(base, action, params = {}, opts = {}) {
  const { token = '', timeoutMs = 30_000 } = opts
  const url = `${String(base).replace(/\/+$/, '')}/${action}`
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`

  const r = await fetchJson(url, { method: 'POST', headers, body: params, timeoutMs })
  if (!r.ok) {
    return {
      ok: false,
      data: null,
      error: r.error ?? `HTTP ${r.status} ${(r.text || '').slice(0, 160)}`,
    }
  }
  const j = r.json ?? {}
  // OneBot 的约定：status === 'ok' 或 retcode === 0
  const good = j.status === 'ok' || j.retcode === 0
  if (!good) {
    return {
      ok: false,
      data: j.data ?? null,
      error: `retcode=${j.retcode ?? '?'} ${j.msg ?? j.wording ?? ''}`.trim(),
    }
  }
  return { ok: true, data: j.data ?? null, error: '' }
}

/**
 * 发群消息。
 *
 * @param {string} base
 * @param {string|number} groupId
 * @param {string} text
 * @param {{ token?: string, timeoutMs?: number }} [opts]
 */
export function sendGroup(base, groupId, text, opts = {}) {
  return callAction(base, 'send_group_msg', {
    group_id: Number(groupId),
    message: [{ type: 'text', data: { text: String(text) } }],
  }, opts)
}

/**
 * 发私聊消息。
 *
 * @param {string} base
 * @param {string|number} userId
 * @param {string} text
 * @param {{ token?: string, timeoutMs?: number }} [opts]
 */
export function sendPrivate(base, userId, text, opts = {}) {
  return callAction(base, 'send_private_msg', {
    user_id: Number(userId),
    message: [{ type: 'text', data: { text: String(text) } }],
  }, opts)
}

/**
 * 取登录信息（selfQQ 自动发现用）。
 *
 * @param {string} base
 * @param {{ token?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, userId: string, nickname: string, error: string }>}
 */
export async function getLoginInfo(base, opts = {}) {
  const r = await callAction(base, 'get_login_info', {}, opts)
  if (!r.ok) return { ok: false, userId: '', nickname: '', error: r.error }
  return {
    ok: true,
    userId: String(r.data?.user_id ?? ''),
    nickname: String(r.data?.nickname ?? ''),
    error: '',
  }
}

/**
 * 取一条消息的原文（引用消息要回查）。
 *
 * OneBot v11 的 `get_msg`：传 message_id，返回那条消息的
 * `message`（段数组或字符串）与 `sender`（昵称/群名片）。
 *
 * ⚠ 这是**读操作** —— 与发消息无关，dryRun 时也照查。
 *
 * @param {string} base
 * @param {number|string} messageId
 * @param {{ token?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, data: any, error: string }>}
 */
export async function getMsg(base, messageId, opts = {}) {
  const id = /^\d+$/.test(String(messageId)) ? Number(messageId) : String(messageId)
  return await callAction(base, 'get_msg', { message_id: id }, { timeoutMs: 10_000, ...opts })
}

/**
 * 按 QQ 单条长度上限把长回复切开。
 *
 * QQ 单条消息有长度限制（各家实现不同，约 4500 字节 / 1500 汉字）。
 * 这里按**字符数**切，并且在自然断点（换行 > 句号 > 逗号）处断，
 * 尽量不把一句话劈成两半。
 *
 * @param {string} text
 * @param {number} [max]  每段最大字符数
 * @returns {string[]}
 */
export function splitLongText(text, max = 1500) {
  const s = String(text ?? '')
  if (!s) return []
  if (s.length <= max) return [s]

  const parts = []
  let rest = s
  while (rest.length > max) {
    // 在 [max*0.6, max] 之间找最靠后的自然断点
    const window = rest.slice(0, max)
    const floor = Math.floor(max * 0.6)
    let cut = -1
    for (const sep of ['\n\n', '\n', '。', '！', '？', '；', '，', ' ']) {
      const idx = window.lastIndexOf(sep)
      if (idx >= floor && idx > cut) cut = idx + sep.length
    }
    if (cut <= 0) cut = max
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts.filter(Boolean)
}
