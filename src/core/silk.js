/**
 * silk.js —— 把 QQ 的语音（SILK）转成能送识别的 WAV
 *
 * ## 为什么需要这一层
 *
 * QQ 的语音文件**后缀写着 .amr，实际是 SILK v3**（文件头 `#!SILK_V3`）。
 * 这是历史惯性 —— 手机 QQ 早期用真 AMR，后来换了编码但没改后缀。
 *
 * 直接后果：
 *   - ffmpeg **不认识** SILK（`Unknown input format: 'silk'`）→ 转不了
 *   - 硅基流动等 API 也不收 SILK（实测 HTTP 500）→ 认不出
 *
 * ## 谁会解 SILK
 *
 * **NapCat 自己会。** 它的 `napcat.mjs` 里带着 silk 解码器：
 *   - `isSilk()`      —— 读前 10 字节判断是不是 `#!SILK`
 *   - `decodeAudioToPCM()` / `convertToPCM()` —— 解成 PCM
 *   - `convertAudioFmt()` —— 转成别的格式
 *
 * 而 OneBot 的 `get_record` 动作把这件事暴露出来了：
 *   `get_record { file, out_format: "wav" }` → NapCat 解码 + 转码 + 回 base64
 *
 * 所以桥侧**不自己解**，而是把活交给 NapCat —— 它有解码器，还知道文件在哪。
 *
 * ## 兜底
 *
 * NapCat 说「文件不认识」时，退回让 ffmpeg 试一把
 * （万一对方不是 NapCat，或者给的是真 AMR）。
 *
 * @module core/silk
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'

const pexec = promisify(execFile)

/** SILK v3 的文件头。 */
const SILK_MAGIC = '#!SILK_V3'

/**
 * 这是不是 SILK 语音。
 *
 * 读前 10 字节看有没有 `#!SILK`：
 *   - `#!SILK_V3`  → 标准 SILK v3
 *   - `#!SILK_V3` 但前面还带一个 0x02 → 带长度前缀的变体
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isSilkFile(filePath) {
  try {
    const fd = readFileSync(filePath).subarray(0, 10)
    const head = fd.toString('latin1')
    return head.includes(SILK_MAGIC)
  } catch {
    return false
  }
}

/**
 * 这个文件后缀叫 .amr 但其实是 SILK（QQ 的老毛病）。
 *
 * ⚠ 只看后缀**不够**：真有 AMR 的时候也存在。必须看文件头。
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function looksLikeSilkByName(filePath) {
  const name = basename(String(filePath ?? '')).toLowerCase()
  if (!name.endsWith('.amr') && !name.endsWith('.silk') && !name.endsWith('.slk')) return false
  return isSilkFile(filePath)
}

/**
 * 走 NapCat 的 `get_record` 解码 + 转码。
 *
 * @param {string} filePath  本地 SILK 文件路径
 * @param {(action: string, params: any) => Promise<any>} callOneBot
 * @param {{ log?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, path: string, bytes: number, error: string, via: string }>}
 */
export async function decodeSilkViaOneBot(filePath, callOneBot, opts = {}) {
  const { log, timeoutMs = 60_000 } = opts
  if (!callOneBot) return { ok: false, path: '', bytes: 0, error: '没有 OneBot 通道', via: 'onebot' }

  let res
  try {
    res = await callOneBot('get_record', { file: filePath, out_format: 'wav' }, timeoutMs)
  } catch (err) {
    return { ok: false, path: '', bytes: 0, error: String(err?.message ?? err), via: 'onebot' }
  }

  const data = res?.data ?? res ?? {}
  // NapCat 的 get_record 会回 base64（转码后）或直接给路径
  const b64 = String(data.base64 ?? '')
  if (b64) {
    try {
      const buf = Buffer.from(b64, 'base64')
      if (!buf.length) return { ok: false, path: '', bytes: 0, error: 'base64 解出来是空的', via: 'onebot' }
      // NapCat 在文件旁边写 `<原文件>.wav`，直接用它
      const path = `${filePath}.wav`
      if (existsSync(path)) {
        return { ok: true, path, bytes: buf.length, error: '', via: 'onebot' }
      }
      // 旁边没有就存到临时目录
      const { writeFileSync, mkdirSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tmpdir } = await import('node:os')
      const dir = join(tmpdir(), 'fqb-voice')
      mkdirSync(dir, { recursive: true })
      const out = join(dir, `voice-${Date.now()}.wav`)
      writeFileSync(out, buf)
      return { ok: true, path: out, bytes: buf.length, error: '', via: 'onebot' }
    } catch (err) {
      return { ok: false, path: '', bytes: 0, error: String(err?.message ?? err), via: 'onebot' }
    }
  }

  // 没给 base64，但给了本地路径（NapCat 有时这么回）
  const p = String(data.file ?? data.url ?? '')
  if (p && existsSync(p)) {
    return { ok: true, path: p, bytes: 0, error: '', via: 'onebot' }
  }

  const err = String(res?.error ?? data.message ?? 'NapCat 解不了这个语音')
  log?.warn?.(`NapCat 解 SILK 失败：${err}`)
  return { ok: false, path: '', bytes: 0, error: err, via: 'onebot' }
}

/**
 * 让 ffmpeg 转一次（兜底：真 AMR / 对方不是 NapCat 的情况）。
 *
 * @param {string} filePath
 * @param {string} outPath
 * @param {{ ffmpeg?: string, log?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, error: string }>}
 */
export async function transcodeWithFfmpeg(filePath, outPath, opts = {}) {
  const { ffmpeg = 'ffmpeg', log, timeoutMs = 60_000 } = opts
  try {
    await pexec(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', filePath,
      '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le',
      outPath,
    ], { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
    if (!existsSync(outPath)) return { ok: false, error: 'ffmpeg 跑完了但没产出文件' }
    return { ok: true, error: '' }
  } catch (err) {
    const msg = String(err?.stderr ?? err?.message ?? err).slice(0, 300)
    log?.warn?.(`ffmpeg 转码失败：${msg}`)
    return { ok: false, error: msg }
  }
}

/**
 * 走 NapCat 的 `fetch_ptt_text`：让 **QQ 官方**把语音转成文字。
 *
 * ## 为什么这是最稳的一条路
 *
 * NapCat 有个扩展动作 `fetch_ptt_text`，它调的是 QQ 自己的
 * 「语音转文字」能力（`translatePtt2Text`），直接回 `{ text }`。
 *
 * 对比其它三条路：
 *   - 本地 SILK 解码 → 得先拿到文件，NapCat 的 get_record 只认 OB11 编码 id
 *   - 宿主 SenseVoice → 得先解 SILK 成 WAV，多一层
 *   - 硅基流动 API   → 同上，而且要外传音频
 *
 * 这条路：不用解 SILK、不用本地模型、不用 API、不外传音频，直接问 QQ 要字。
 *
 * ⚠ 它收的是**这条消息的 id**（message_id），不是语音文件的 id。
 *
 * @param {(action: string, params: any) => Promise<any>} callOneBot
 * @param {string} messageId
 * @param {{ log?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, text: string, error: string }>}
 */
export async function fetchPttText(callOneBot, messageId, opts = {}) {
  const { log, timeoutMs = 30_000 } = opts
  if (!callOneBot) return { ok: false, text: '', error: '没有 OneBot 通道' }
  const id = String(messageId ?? '').trim()
  if (!id) return { ok: false, text: '', error: '没有 message_id' }

  let res
  try {
    res = await callOneBot('fetch_ptt_text', { message_id: /^-?\d+$/.test(id) ? Number(id) : id }, timeoutMs)
  } catch (err) {
    return { ok: false, text: '', error: String(err?.message ?? err) }
  }

  if (!res?.ok) {
    const err = String(res?.error ?? '取不到转写结果')
    log?.debug?.(`fetch_ptt_text 没成：${err}`)
    return { ok: false, text: '', error: err }
  }

  const text = String(res?.data?.text ?? res?.data?.result ?? '').trim()
  if (!text) return { ok: false, text: '', error: '转写结果为空' }
  return { ok: true, text, error: '' }
}
