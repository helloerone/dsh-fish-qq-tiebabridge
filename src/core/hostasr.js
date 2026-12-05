/**
 * hostasr.js —— 用宿主自带的语音识别服务转文字
 *
 * ## 为什么优先用宿主，而不是自己调 API
 *
 * 宿主里装着三个语音插件（本机都已启用）：
 *   - `@deepseek-ai/dsh-experimental-speech-to-text`            服务（provider 注册表）
 *   - `@deepseek-ai/dsh-experimental-speech-to-text-sensevoice` 本地 SenseVoice ONNX
 *   - `@deepseek-ai/dsh-experimental-api-speech-to-text`       API 方式
 *
 * 用户在 DSH 设置里已经下好了 SenseVoice 的模型
 * （`~/.dsh/speech-to-text/sensevoice/`，228MB int8 + silero VAD）。
 *
 * `ctx.speechToText` 就是这些插件合起来暴露出来的接口：
 *   resolve({audio})  → 挑好 provider，钉住这次要用的
 *   transcribe(spec)  → 真的跑一遍
 *
 * 用它比自己调 API 好：
 *   - 模型已经下好了，不用再配 Key
 *   - 本地跑，不花钱、不外传音频
 *   - 以后 DSH 换 provider，桥不用改
 *
 * ## 输入格式是硬要求
 *
 * 服务只认 **16kHz 单声道 PCM16 WAV**：
 *   - 采样率 16000
 *   - 单声道
 *   - PCM 16bit
 *   - 标准 RIFF/WAVE 容器（`fmt ` 之后**直接**是 `data`，不能夹 LIST/INFO）
 *
 * ffmpeg 默认会塞 LIST/INFO，服务会拒。所以这里自己拼容器。
 *
 * @module core/hostasr
 */

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 服务要求的采样率。 */
export const SAMPLE_RATE = 16_000

/** WAV 头长度（RIFF + fmt + data 三个块）。 */
const HEADER_BYTES = 44

/**
 * 这个 WAV 是不是服务认的那种布局。
 *
 * @param {Uint8Array} audio
 * @returns {boolean}
 */
export function isCanonicalWav(audio) {
  if (!audio || audio.length < HEADER_BYTES) return false
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength)
  const tag = (o) => String.fromCharCode(
    view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3),
  )
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data') return false
  if (view.getUint32(4, true) !== audio.length - 8) return false
  if (view.getUint32(16, true) !== 16) return false
  if (view.getUint16(20, true) !== 1) return false   // PCM
  if (view.getUint16(22, true) !== 1) return false   // 单声道
  if (view.getUint32(24, true) !== SAMPLE_RATE) return false
  if (view.getUint16(34, true) !== 16) return false  // PCM16
  const dataBytes = view.getUint32(40, true)
  return audio.length === HEADER_BYTES + dataBytes && dataBytes % 2 === 0
}

/**
 * 给裸 PCM 套上标准 WAV 容器。
 *
 * ⚠ 不信任 ffmpeg 自己写的容器 —— 它会在 `fmt ` 后面塞 LIST/INFO，
 *   服务会直接拒。所以自己拼。
 *
 * @param {Buffer} pcm  16kHz 单声道 PCM16 裸数据
 * @returns {Uint8Array}
 */
export function wrapCanonicalWav(pcm) {
  const dataBytes = pcm.length
  const buf = Buffer.alloc(HEADER_BYTES + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(HEADER_BYTES - 8 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  pcm.copy(buf, HEADER_BYTES)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

/**
 * 跑一次 ffmpeg，把任意音频转成 16kHz 单声道 PCM16 裸数据。
 *
 * @param {string} inputPath
 * @param {string} outputPath
 * @param {{ ffmpeg?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, error: string }>}
 */
export function pcmFromFfmpeg(inputPath, outputPath, opts = {}) {
  const { ffmpeg = 'ffmpeg', timeoutMs = 60_000 } = opts
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-ar', String(SAMPLE_RATE), '-ac', '1', '-f', 's16le', '-c:a', 'pcm_s16le',
      outputPath,
    ], { windowsHide: true })
    let stderr = ''
    child.stderr?.on('data', (c) => {
      stderr += c
      if (stderr.length > 2000) stderr = stderr.slice(-2000)
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({
      ok: code === 0,
      error: code === 0 ? '' : `ffmpeg exited with code ${code}: ${stderr.slice(-300)}`,
    }))
  })
}

/**
 * 用宿主的语音服务转写一段音频文件。
 *
 * @param {string} filePath  音频文件（任意 ffmpeg 能读的格式）
 * @param {any} speechToText  `ctx.speechToText`（宿主服务）
 * @param {{ ffmpeg?: string, language?: string, log?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, text: string, error: string, via: string }>}
 */
export async function transcribeWithHost(filePath, speechToText, opts = {}) {
  const { ffmpeg = 'ffmpeg', language, log, timeoutMs = 120_000 } = opts

  if (!speechToText || typeof speechToText.resolve !== 'function') {
    return { ok: false, text: '', error: '宿主没挂语音识别服务（speechToText）', via: 'host' }
  }

  const dir = mkdtempSync(join(tmpdir(), 'fqb-asr-'))
  try {
    const pcmPath = join(dir, 'out.pcm')
    let pcm
    try {
      const r = await pcmFromFfmpeg(filePath, pcmPath, { ffmpeg, timeoutMs })
      if (!r.ok) return { ok: false, text: '', error: r.error, via: 'host' }
      pcm = readFileSync(pcmPath)
    } catch (err) {
      return { ok: false, text: '', error: `ffmpeg 跑不起来：${err?.message ?? err}`, via: 'host' }
    }
    if (!pcm.length) return { ok: false, text: '', error: '转出来是空音频', via: 'host' }

    const wav = wrapCanonicalWav(pcm)

    let spec
    try {
      spec = speechToText.resolve({ audio: wav, ...(language ? { language } : {}) })
    } catch (err) {
      return { ok: false, text: '', error: `挑识别器失败：${err?.message ?? err}`, via: 'host' }
    }

    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    try {
      const transcript = await speechToText.transcribe(spec, ac.signal)
      const text = String(transcript?.text ?? '').trim()
      if (!text) return { ok: false, text: '', error: '识别结果是空的', via: 'host' }
      return { ok: true, text, error: '', via: 'host' }
    } catch (err) {
      const aborted = err?.name === 'AbortError'
      const msg = aborted ? `超时（${timeoutMs}ms）` : String(err?.message ?? err)
      log?.warn?.(`宿主语音识别失败：${msg}`)
      return { ok: false, text: '', error: msg, via: 'host' }
    } finally {
      clearTimeout(timer)
    }
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}
