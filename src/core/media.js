/**
 * media.js —— 图片 / 语音 / 视频处理
 *
 * ## 三种媒体的现状（2026-12-03）
 *
 * | 类型 | fish 能接吗 | 做法 |
 * | --- | --- | --- |
 * | 图片 | ✅ 能 | `/say` 的 `image` 字段传 base64，它存盘后给她一个路径，她用 read_image 看 |
 * | 语音 | ❌ 不能 | fish 的 `/say` 没有语音字段。**必须先转成文字再递进去** |
 * | 视频 | ❌ 不能 | 同上，而且视频要先抽帧 → 图片，再递 |
 *
 * ## 所以这一层的职责
 *
 *   - 图片：下载 → base64 → 塞进 /say 的 image
 *   - 语音：调外部转写命令（用户自备，比如 SenseVoice / whisper）→ 得到文字
 *   - 视频：抽帧 → 图片（或直接告诉用户"先不做"）
 *
 * ## 为什么下载图片而不是直接把 URL 给 fish
 *
 * fish 的 image 字段只认 base64，不认 URL。而且 QQ 的图片 URL 有防盗链、
 * 几小时就过期 —— 直接把 URL 存下来，她过一会儿想看就打不开了。
 */

import { writeFileSync, mkdirSync, existsSync, statSync, readFileSync } from 'node:fs'
import { join, extname } from 'node:path'
import { createHash } from 'node:crypto'

/** 单张图最大多少字节（fish 自己的限制是 12MB 的 body，留点余量） */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/**
 * 下载图片并转成 fish 能接的 data URL。
 *
 * @param {string} url
 * @param {{ timeoutMs?: number, log?: any }} [opts]
 * @returns {Promise<{ ok: boolean, dataUrl: string, bytes: number, error: string }>}
 */
export async function fetchImageAsDataUrl(url, opts = {}) {
  const { timeoutMs = 20_000, log } = opts
  const { requestBinary } = await import('./httpclient.js')
  try {
    const r = await requestBinary(url, { timeoutMs, maxBytes: MAX_IMAGE_BYTES })
    if (!r.ok || !r.buf) {
      return { ok: false, dataUrl: '', bytes: 0, error: r.error ?? `HTTP ${r.status}` }
    }
    const buf = r.buf
    // 有的图床回 application/octet-stream，按文件头猜
    const ct = String(r.contentType).split(';')[0].trim()
    const mime = ct.startsWith('image/') ? ct : sniffImageMime(buf)
    if (!mime) {
      return { ok: false, dataUrl: '', bytes: buf.length, error: '不是图片' }
    }
    return {
      ok: true,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      bytes: buf.length,
      error: '',
    }
  } catch (err) {
    log?.warn?.(`下载图片失败：${err?.message ?? err}`)
    return { ok: false, dataUrl: '', bytes: 0, error: String(err?.message ?? err) }
  }
}

/** 从文件头猜 MIME（只认最常见的四种）。 */
export function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return ''
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  // GIF
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif'
  // WebP
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return ''
}

/**
 * 下载文件（语音 / 视频）到本地磁盘。
 *
 * @param {string} url
 * @param {string} dir
 * @param {{ prefix?: string, timeoutMs?: number, maxBytes?: number, log?: any }} [opts]
 * @returns {Promise<{ ok: boolean, path: string, bytes: number, error: string }>}
 */
export async function downloadToFile(url, dir, opts = {}) {
  const { prefix = 'media', timeoutMs = 60_000, maxBytes = 64 * 1024 * 1024, log } = opts
  mkdirSync(dir, { recursive: true })
  const { requestBinary } = await import('./httpclient.js')
  try {
    const r = await requestBinary(url, { timeoutMs, maxBytes })
    if (!r.ok || !r.buf) {
      return { ok: false, path: '', bytes: 0, error: r.error ?? `HTTP ${r.status}` }
    }
    const buf = r.buf
    const ext = guessExt(url, buf)
    const name = `${prefix}-${createHash('sha1').update(buf).digest('hex').slice(0, 12)}${ext}`
    const path = join(dir, name)
    if (!existsSync(path)) writeFileSync(path, buf)
    return { ok: true, path, bytes: buf.length, error: '' }
  } catch (err) {
    log?.warn?.(`下载失败：${err?.message ?? err}`)
    return { ok: false, path: '', bytes: 0, error: String(err?.message ?? err) }
  }
}

function guessExt(url, buf) {
  const fromUrl = extname(String(url).split('?')[0] ?? '')
  if (fromUrl && fromUrl.length <= 6) return fromUrl
  // 按魔数猜
  if (buf.slice(0, 4).toString('ascii') === 'fLaC') return '.flac'
  if (buf.slice(0, 3).toString('ascii') === 'ID3') return '.mp3'
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return '.mp3'
  if (buf.slice(0, 4).toString('ascii') === 'OggS') return '.ogg'
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return '.m4a'
  return '.bin'
}

/**
 * 调外部命令做语音转文字。
 *
 * **插件自己不带模型**——和 fish 的做法一致（它也是「只探测不安装」）。
 * 用户自备命令，配置里写成一个模板，`{file}` 会被替换成音频路径。
 *
 * 例：
 *   "python D:/tools/asr_cli.py {file}"
 *   "whisper {file} --model small --output-txt"
 *
 * @param {string} file       音频文件路径
 * @param {string} template   命令模板，含 {file}
 * @param {{ timeoutMs?: number, log?: any, shell?: string }} [opts]
 * @returns {Promise<{ ok: boolean, text: string, error: string }>}
 */
export async function transcribeAudio(file, template, opts = {}) {
  const { timeoutMs = 180_000, log } = opts
  if (!template || !template.trim()) {
    return { ok: false, text: '', error: '没配语音转写命令' }
  }
  if (!template.includes('{file}')) {
    return { ok: false, text: '', error: '命令模板里没有 {file}，不知道把音频路径放哪' }
  }
  // 路径里有空格时必须加引号
  const cmd = template.replace(/\{file\}/g, `"${file}"`)

  try {
    const { exec } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const run = promisify(exec)
    const { stdout, stderr } = await run(cmd, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    })
    // 约定：转写结果从 stdout 取，去掉首尾空白
    let text = String(stdout ?? '').trim()
    if (!text) {
      // 有的工具写到 stderr
      text = String(stderr ?? '').trim()
    }
    if (!text) return { ok: false, text: '', error: '命令跑完了但没有输出' }
    // 有些 CLI 会在前面打日志，只取最后一段像人话的
    const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    text = lines.length > 1 ? lines[lines.length - 1] : lines[0]
    return { ok: true, text, error: '' }
  } catch (err) {
    const msg = String(err?.stderr ?? err?.message ?? err).slice(0, 300)
    log?.warn?.(`语音转写失败：${msg}`)
    return { ok: false, text: '', error: msg }
  }
}

/**
 * 抽视频帧（需要 ffmpeg）。
 *
 * fish 自己用 ffmpeg 抽帧拼 contact sheet 给它「看」，那是给 bili 用的。
 * 对 QQ 视频，最简单可靠的做法是：抽 1 帧当图片递进去。
 *
 * @param {string} videoPath
 * @param {string} outDir
 * @param {{ ffmpeg?: string, atSeconds?: number, timeoutMs?: number, log?: any }} [opts]
 * @returns {Promise<{ ok: boolean, path: string, error: string }>}
 */
export async function grabVideoFrame(videoPath, outDir, opts = {}) {
  const { ffmpeg = 'ffmpeg', atSeconds = 1, timeoutMs = 60_000, log } = opts
  mkdirSync(outDir, { recursive: true })
  const out = join(outDir, `frame-${createHash('sha1').update(String(videoPath) + atSeconds).digest('hex').slice(0, 10)}.jpg`)
  if (existsSync(out) && statSync(out).size > 0) {
    return { ok: true, path: out, error: '' }
  }
  try {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const run = promisify(execFile)
    await run(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-ss', String(atSeconds),
      '-i', videoPath,
      '-frames:v', '1',
      '-q:v', '3',
      '-y', out,
    ], { timeout: timeoutMs, windowsHide: true })
    if (!existsSync(out) || statSync(out).size === 0) {
      return { ok: false, path: '', error: '抽帧没产出文件' }
    }
    return { ok: true, path: out, error: '' }
  } catch (err) {
    const msg = String(err?.message ?? err).slice(0, 200)
    log?.warn?.(`抽帧失败：${msg}`)
    return { ok: false, path: '', error: msg }
  }
}

/** 本地图片 → data URL（给「抽帧后递进去」用）。 */
export function fileToDataUrl(path) {
  try {
    const buf = readFileSync(path)
    const mime = sniffImageMime(buf) || 'image/jpeg'
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}`, error: '' }
  } catch (err) {
    return { ok: false, dataUrl: '', error: String(err?.message ?? err) }
  }
}
