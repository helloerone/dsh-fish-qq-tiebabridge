/**
 * mediaflow.js —— 媒体处理主流程
 *
 * 把「QQ 消息里的图片/语音/视频」变成 fish 能接的东西。
 *
 * ## 三种媒体的处理路径
 *
 *   图片 → 下载 → base64 → /say 的 image 字段
 *         她存盘后拿到路径，用 read_image 真正「看见」
 *
 *   语音 → 下载 → 外部命令转写 → 文字拼进正文
 *         fish 的 /say 没有语音字段，只能转文字
 *
 *   视频 → 下载 → ffmpeg 抽一帧 → base64 → /say 的 image
 *         fish 没有视频字段；抽帧给她看一帧，比什么都看不到强
 *
 * ## 失败时怎么办
 *
 * **永远不因为媒体处理失败就把整条消息丢掉。**
 * 退化成文字占位（`[图片]` / `[语音]` / `[视频]`）+ 一句说明，
 * 至少她知道「有人发了张图」，而不是完全没收到。
 */

import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { fetchImageAsDataUrl, downloadToFile, grabVideoFrame, fileToDataUrl } from './media.js'
import { transcribe } from './asr.js'
import { transcribeWithHost } from './hostasr.js'
import { decodeSilkViaOneBot, looksLikeSilkByName, fetchPttText, transcodeWithFfmpeg } from './silk.js'

/**
 * 选一个识别器来转这段音频。
 *
 * 优先级：
 *   ① 宿主的语音服务（ctx.speechToText）—— 用 DSH 设置里下好的模型
 *      （SenseVoice 等），本地跑、不花钱、不外传音频
 *   ② 配置里的 API Key（硅基流动等）
 *   ③ 配置里的本地命令
 *
 * ⚠ 前一个失败会往后试，但**不会**把音频同时送两个地方 ——
 *   隐私上没必要，而且慢。
 *
 * @param {string} audioPath
 * @param {any} config
 * @param {any} deps
 * @param {any} log
 * @returns {Promise<{ ok: boolean, text: string, error: string, via: string }>}
 */
async function runTranscriber(audioPath, config, deps, log) {
  const speechToText = deps?.speechToText
  const ffmpeg = String(config.media?.ffmpegPath ?? '').trim() || 'ffmpeg'

  if (speechToText && typeof speechToText.resolve === 'function') {
    const r = await transcribeWithHost(audioPath, speechToText, {
      ffmpeg,
      log,
      timeoutMs: config.asr?.timeoutMs ?? 120_000,
    })
    if (r.ok) return r
    log?.debug?.(`宿主语音识别没成（${r.error}），试下一个`)
  }

  return transcribe(audioPath, config, { log })
}

/**
 * @typedef {Object} MediaResult
 * @property {string} imageDataUrl   可直接塞进 /say 的 image
 * @property {string} extraText      要拼进正文的补充文字（语音转写、失败说明）
 * @property {string[]} notes        处理过程说明（进日志）
 */

/**
 * 处理一条消息里的所有媒体。
 *
 * @param {import('../onebot/events.js').NormalizedMessage} msg
 * @param {any} config
 * @param {{ log?: any, dataDir: string, callOneBot?: any }} deps
 * @returns {Promise<MediaResult>}
 */
export async function processMedia(msg, config, deps) {
  const { log, dataDir, callOneBot } = deps
  const out = { imageDataUrl: '', extraText: '', notes: [] }
  const tmpBase = join(dataDir, config.media?.tmpDir ?? 'media')

  // ---------- 语音：优先，因为要转成文字 ----------
  //
  // ⚠ QQ 的语音 record 段给的是**本地文件路径**（不是 URL）：
  //   NapCat 的 enableLocalFile2Url=false，所以 url 字段常常是空的。
  //   之前这里一律当 URL 去下载 → 必然失败 → 语音永远是「[语音]」占位。
  //
  // 现在的路径：
  //   ① 本地路径 → 直接用
  //   ② 是 SILK（QQ 的 .amr 其实是 SILK v3）→ 借 NapCat 的解码器转成 WAV
  //   ③ URL → 下载
  //   然后交给识别器：宿主语音服务优先，配置的 API 兜底。
  const records = Array.isArray(msg.records) ? msg.records : []
  if (records.length) {
    const hasHost = Boolean(deps.speechToText)
    const hasApi = Boolean(String(config.asr?.apiKey ?? '').trim())
    const hasCmd = Boolean(String(config.media?.speechToText ?? '').trim())
    // ⚠ fetch_ptt_text（QQ 官方转写）不需要任何配置，
    //   所以即使本地/API 都没配，也还有这条路可以试。
    if (!hasHost && !hasApi && !hasCmd && !msg.messageId) {
      out.notes.push('语音：没配转写，只留占位')
      out.extraText += '\n（有人发了语音，但这边没配转写，听不到内容）'
    } else {
      const first = String(records[0] ?? '')
      let audioPath = ''
      let how = ''

      if (first && existsSync(first)) {
        // ① 本地文件就在手边
        audioPath = first
        how = '本地文件'
      } else if (/^https?:\/\//i.test(first)) {
        // ③ URL：下载
        const dl = await downloadToFile(first, tmpBase, { prefix: 'voice', timeoutMs: 60_000, log })
        if (dl.ok) {
          audioPath = dl.path
          how = '下载'
        } else {
          out.notes.push(`语音下载失败：${dl.error}`)
          out.extraText += '\n（有人发了语音，但没下载下来）'
        }
      } else {
        // ② 别的地方（文件名 / base64://）→ 问 OneBot 要
        const url = await resolveMediaUrl(first, callOneBot)
        if (url) {
          const dl = await downloadToFile(url, tmpBase, { prefix: 'voice', timeoutMs: 60_000, log })
          if (dl.ok) {
            audioPath = dl.path
            how = '下载'
          } else {
            out.notes.push(`语音下载失败：${dl.error}`)
            out.extraText += '\n（有人发了语音，但没下载下来）'
          }
        }
      }

      if (audioPath) {
        // ① 最稳的一条：NapCat 的 fetch_ptt_text —— 走 QQ 官方的「语音转文字」，
        //    不用我们解 SILK、不用本地模型、不用 API、不外传音频。
        //    它收的是**这条消息的 id**（message_id），不是语音文件的 id。
        if (msg.messageId) {
          const pt = await fetchPttText(callOneBot, msg.messageId, { log })
          if (pt.ok && pt.text) {
            out.extraText += '\n（语音转文字：' + pt.text + '）'
            out.notes.push('语音→文字（QQ官方）：' + pt.text.slice(0, 40))
            audioPath = '' // 拿到字了，不用再走本地识别
          } else if (pt.error) {
            out.notes.push('QQ 官方转写没成：' + pt.error)
          }
        }

        // SILK 要先解码：ffmpeg 不认 SILK（Unknown input format: 'silk'）。
        //
        // ⚠ 但别因此放弃：官方 url 下下来的是 **AMR**（QQ 服务端转过码），
        //   ffmpeg 能读（amr_nb）。先试 NapCat 的解码器，不行就自己转 WAV。
        if (audioPath && looksLikeSilkByName(audioPath)) {
          const dec = await decodeSilkViaOneBot(audioPath, callOneBot, { log })
          if (dec.ok) {
            audioPath = dec.path
            how = 'SILK 解码'
          } else {
            // 自己转一次：万一这机器上的 ffmpeg 带 silk 支持，也能成
            const wavPath = join(tmpBase, `voice-${Date.now()}.wav`)
            const tc = await transcodeWithFfmpeg(audioPath, wavPath, {
              ffmpeg: String(config.media?.ffmpegPath ?? '').trim() || 'ffmpeg',
              log,
            })
            if (tc.ok) {
              audioPath = wavPath
              how = '转码'
            } else {
              out.notes.push(`语音解码失败：${dec.error}`)
              out.extraText += '\n（有人发了语音，但这边解不开这个格式）'
              audioPath = ''
            }
          }
        }

        if (audioPath) {
          const tr = await runTranscriber(audioPath, config, deps, log)
          if (tr.ok && tr.text) {
            out.extraText += `\n（语音转文字：${tr.text}）`
            out.notes.push(`语音→文字（${tr.via}·${how}）：${tr.text.slice(0, 40)}`)
          } else if (tr.ok && !tr.text) {
            out.notes.push('语音识别结果为空')
            out.extraText += '\n（有人发了语音，听起来是静音或噪音）'
          } else {
            out.notes.push(`语音转写失败：${tr.error}`)
            out.extraText += '\n（有人发了语音，转写没成功）'
          }
        }
      } else if (!out.extraText) {
        out.notes.push('语音：拿不到音频')
        out.extraText += '\n（有人发了语音，但这边没拿到音频）'
      }
    }
  }

  // ---------- 图片 ----------
  const images = Array.isArray(msg.images) ? msg.images : []
  if (images.length && config.media?.image !== false) {
    const first = images[0]
    const url = await resolveMediaUrl(first, callOneBot)
    if (!url) {
      out.notes.push('图片拿不到地址')
    } else {
      const r = await fetchImageAsDataUrl(url, { log })
      if (r.ok) {
        out.imageDataUrl = r.dataUrl
        out.notes.push(`图片 ${Math.round(r.bytes / 1024)}KB`)
        if (images.length > 1) {
          out.extraText += `\n（这条里还有 ${images.length - 1} 张图，这次只递了第一张）`
        }
      } else {
        out.notes.push(`图片下载失败：${r.error}`)
        out.extraText += '\n（有人发了图，但没下载下来）'
      }
    }
  }

  // ---------- 视频：抽一帧 ----------
  const videos = Array.isArray(msg.videos) ? msg.videos : []
  if (videos.length) {
    const ffmpeg = String(config.media?.ffmpegPath ?? '').trim() || 'ffmpeg'
    const first = videos[0]
    const url = await resolveMediaUrl(first, callOneBot)
    const dl = url
      ? await downloadToFile(url, tmpBase, { prefix: 'video', timeoutMs: 120_000, maxBytes: 128 * 1024 * 1024, log })
      : { ok: false, path: '', error: '拿不到视频地址' }
    if (!dl.ok) {
      out.notes.push(`视频下载失败：${dl.error}`)
      out.extraText += '\n（有人发了视频，但没下载下来）'
    } else {
      const frame = await grabVideoFrame(dl.path, tmpBase, {
        ffmpeg,
        atSeconds: config.media?.videoFrameAt ?? 1,
        log,
      })
      if (frame.ok) {
        const fu = fileToDataUrl(frame.path)
        if (fu.ok && !out.imageDataUrl) {
          // 没有图片时才用视频帧占 image 位
          out.imageDataUrl = fu.dataUrl
          out.notes.push('视频抽了一帧')
          out.extraText += '\n（有人发了视频，这是其中一帧）'
        } else {
          out.extraText += '\n（有人发了视频，但这条已经有一张图了，视频帧没递）'
        }
      } else {
        out.notes.push(`抽帧失败：${frame.error}`)
        out.extraText += '\n（有人发了视频，抽帧没成功）'
      }
    }
  }

  return out
}

/**
 * 把 OneBot 给的媒体引用变成可下载的 URL。
 *
 * OneBot 的 image/record/video 段里可能是：
 *   - 完整 http(s) URL  → 直接用
 *   - 文件名（NapCat 的本地缓存）→ 有些实现要调 get_file / get_image 换 URL
 *   - base64:// 前缀     → 直接解
 *
 * @param {string} ref
 * @param {any} callOneBot
 * @returns {Promise<string>}
 */
export async function resolveMediaUrl(ref, callOneBot) {
  const s = String(ref ?? '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('base64://')) {
    // 直接当 data URL 用不了，交给下游——这里返回原样，下载层会失败，
    // 但至少不静默
    return ''
  }
  // 文件名：试着让 OneBot 换成 URL
  if (callOneBot) {
    for (const action of ['get_image', 'get_record', 'get_file']) {
      try {
        const r = await callOneBot(action, { file: s, file_id: s })
        const u = String(r?.data?.url ?? r?.data?.file ?? '')
        if (u && /^https?:\/\//i.test(u)) return u
      } catch { /* 换下一个 */ }
    }
  }
  return ''
}
