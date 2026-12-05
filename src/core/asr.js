/**
 * asr.js —— 语音转文字
 *
 * ## 两条路
 *
 * 1. **API 模式**（推荐）：硅基流动的 `FunAudioLLM/SenseVoiceSmall`
 *    - 实测可用（2026-12-03，HTTP 200）
 *    - 端点：POST https://api.siliconflow.cn/v1/audio/transcriptions
 *    - 表单：file + model
 *    - 返回：{ text, language, usage }
 *
 * 2. **本地命令模式**：用户自备 CLI（whisper / sherpa 等）
 *    - 插件不带模型（和 fish 一样的规矩：只探测不安装）
 *    - 配置里写命令模板，`{file}` 会被替换
 *
 * ## 为什么优先 API
 *
 * 本机虽然下过 SenseVoice 的 onnx 模型（228MB），但**没有 onnxruntime**，
 * 也没有可执行程序——只有模型文件用不了。API 是现成的。
 */

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const SILICONFLOW_URL = 'https://api.siliconflow.cn/v1/audio/transcriptions'
const SILICONFLOW_MODEL = 'FunAudioLLM/SenseVoiceSmall'

/**
 * 用硅基流动的 SenseVoice 转写。
 *
 * @param {string} filePath 本地音频文件
 * @param {{ apiKey: string, model?: string, timeoutMs?: number, language?: string, log?: any }} opts
 * @returns {Promise<{ ok: boolean, text: string, error: string, seconds: number }>}
 */
export async function transcribeWithSiliconFlow(filePath, opts) {
  const {
    apiKey,
    model = SILICONFLOW_MODEL,
    timeoutMs = 120_000,
    language = 'zh',
    log,
  } = opts

  if (!apiKey) return { ok: false, text: '', error: '没配硅基流动的 API Key', seconds: 0 }

  let buf
  try {
    buf = readFileSync(filePath)
  } catch (err) {
    return { ok: false, text: '', error: `读不到音频：${err?.message ?? err}`, seconds: 0 }
  }
  if (!buf.length) return { ok: false, text: '', error: '音频是空文件', seconds: 0 }
  // 硅基流动单次有大小上限（约 25MB），超了会 413
  if (buf.length > 24 * 1024 * 1024) {
    return { ok: false, text: '', error: `音频太大（${Math.round(buf.length / 1024 / 1024)}MB）`, seconds: 0 }
  }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const form = new FormData()
    form.append('file', new Blob([buf], { type: guessAudioMime(filePath) }), basename(filePath))
    form.append('model', model)

    const res = await fetch(SILICONFLOW_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: ac.signal,
    })
    const raw = await res.text()

    if (!res.ok) {
      log?.warn?.(`SenseVoice HTTP ${res.status}：${raw.slice(0, 200)}`)
      return { ok: false, text: '', error: `HTTP ${res.status}：${raw.slice(0, 160)}`, seconds: 0 }
    }

    let j
    try { j = JSON.parse(raw) } catch {
      return { ok: false, text: '', error: '响应不是 JSON', seconds: 0 }
    }
    const text = String(j.text ?? '').trim()
    const seconds = Number(j.usage?.seconds ?? 0)
    if (!text) {
      return { ok: true, text: '', error: '', seconds, note: '识别结果为空（可能是静音或纯噪音）' }
    }
    return { ok: true, text, error: '', seconds }
  } catch (err) {
    const aborted = err?.name === 'AbortError'
    const msg = aborted ? `超时（${timeoutMs}ms）` : String(err?.message ?? err)
    log?.warn?.(`SenseVoice 调用失败：${msg}`)
    return { ok: false, text: '', error: msg, seconds: 0 }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 用外部命令转写（用户自备 CLI）。
 *
 * @param {string} filePath
 * @param {string} template  含 {file} 的命令模板
 * @param {{ timeoutMs?: number, log?: any }} [opts]
 * @returns {Promise<{ ok: boolean, text: string, error: string }>}
 */
export async function transcribeWithCommand(filePath, template, opts = {}) {
  const { timeoutMs = 180_000, log } = opts
  const tpl = String(template ?? '').trim()
  if (!tpl) return { ok: false, text: '', error: '没配命令模板' }
  if (!tpl.includes('{file}')) return { ok: false, text: '', error: '命令模板里没有 {file}' }

  const cmd = tpl.replace(/\{file\}/g, `"${filePath}"`)
  try {
    const { exec } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { stdout, stderr } = await promisify(exec)(cmd, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    })
    let text = String(stdout ?? '').trim() || String(stderr ?? '').trim()
    if (!text) return { ok: false, text: '', error: '命令跑完了但没有输出' }
    // 多行时取最后一行（很多 CLI 前面打日志）
    const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    text = lines.length > 1 ? lines[lines.length - 1] : lines[0]
    return { ok: true, text, error: '' }
  } catch (err) {
    const msg = String(err?.stderr ?? err?.message ?? err).slice(0, 300)
    log?.warn?.(`命令转写失败：${msg}`)
    return { ok: false, text: '', error: msg }
  }
}

/** 按扩展名猜 MIME。 */
export function guessAudioMime(path) {
  const s = String(path).toLowerCase()
  if (s.endsWith('.wav')) return 'audio/wav'
  if (s.endsWith('.mp3')) return 'audio/mpeg'
  if (s.endsWith('.m4a')) return 'audio/mp4'
  if (s.endsWith('.ogg') || s.endsWith('.opus')) return 'audio/ogg'
  if (s.endsWith('.flac')) return 'audio/flac'
  if (s.endsWith('.amr')) return 'audio/amr'
  if (s.endsWith('.silk')) return 'audio/silk'
  return 'audio/wav'
}

/**
 * 统一入口：按配置选路径。
 *
 * 优先级：
 *   1. 配了 asr.apiKey → 走硅基流动 API
 *   2. 配了 media.speechToText 命令 → 走本地命令
 *   3. 都没有 → 报「都没配」
 *
 * @param {string} filePath
 * @param {any} cfg
 * @param {{ log?: any }} [opts]
 */
export async function transcribe(filePath, cfg, opts = {}) {
  const apiKey = String(cfg?.asr?.apiKey ?? '').trim()
  if (apiKey) {
    const r = await transcribeWithSiliconFlow(filePath, {
      apiKey,
      model: cfg?.asr?.model || SILICONFLOW_MODEL,
      timeoutMs: cfg?.asr?.timeoutMs ?? 120_000,
      log: opts.log,
    })
    return { ...r, via: 'siliconflow' }
  }
  const tpl = String(cfg?.media?.speechToText ?? '').trim()
  if (tpl) {
    const r = await transcribeWithCommand(filePath, tpl, {
      timeoutMs: cfg?.media?.speechTimeoutMs ?? 180_000,
      log: opts.log,
    })
    return { ...r, via: 'command' }
  }
  return { ok: false, text: '', error: '没配语音转写（asr.apiKey 或 media.speechToText 都要空）', via: 'none' }
}
