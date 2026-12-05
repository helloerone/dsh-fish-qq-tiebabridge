/**
 * events.js —— OneBot v11 事件解析
 *
 * 只做一件事：把 OneBot 上报的原始事件，变成一个**内部统一结构**，
 * 后面的字段映射（fish/fields.js）只看这个结构，不再碰原始报文。
 *
 * 为什么单独一层：NapCat、SnowLuma、LLOneBot 的报文大同小异但不完全一样
 * （sender 字段有时缺、message 有时是 string 有时是 array）。
 * 把这些差异全部收在这一层，映射层就能写得很干净。
 *
 * OneBot v11 消息事件的样子（简化）：
 *   {
 *     "post_type": "message",
 *     "message_type": "group" | "private",
 *     "sub_type": "normal" | "anonymous" | "friend" | "group",
 *     "self_id": 123456,          // 机器人自己
 *     "user_id": 10001,           // 发送者
 *     "group_id": 987654,         // 仅群聊
 *     "message": [ ...段数组... ] | "纯文本",
 *     "raw_message": "...",
 *     "sender": {
 *       "user_id": 10001,
 *       "nickname": "老张",
 *       "card": "群名片",          // 仅群聊有
 *       "role": "member"|"admin"|"owner"
 *     },
 *     "time": 1700000000
 *   }
 */

/**
 * @typedef {Object} NormalizedMessage
 * @property {'group'|'private'} type
 * @property {string} userId        发送者 QQ 号
 * @property {string} selfId        机器人 QQ 号
 * @property {string} groupId       仅群聊
 * @property {string} speaker       显示名（群名片优先）
 * @property {string} nickname      昵称（不带群名片）
 * @property {string} role          群身份（owner/admin/member），私聊为空
 * @property {string} text          转成纯文本的正文
 * @property {string[]} images      图片 URL 列表
 * @property {boolean} atSelf       这条消息是否 @ 了机器人
 * @property {string} replyTo       引用的消息 id（若有）
 * @property {number} time          秒级时间戳
 */

/**
 * 消息段 → 纯文本 + 图片列表。
 * @param {any} segments
 * @param {string} [selfId]
 * @returns {{ text: string, images: string[], atSelf: boolean, replyTo: string }}
 */
export function segmentsToText(segments, selfId = '') {
  const texts = []
  const images = []
  /** 语音文件（OneBot 的 record 段通常带 url 或 file） */
  const records = []
  /** 视频文件 */
  const videos = []
  let atSelf = false
  let replyTo = ''

  // 少数实现直接给纯字符串（CQ 码或裸文本）
  if (typeof segments === 'string') {
    return { text: segments, images, records, videos, atSelf, replyTo }
  }
  if (!Array.isArray(segments)) {
    return { text: '', images, records, videos, atSelf, replyTo }
  }

  for (const seg of segments) {
    const type = String(seg?.type ?? '')
    const data = seg?.data ?? {}
    switch (type) {
      case 'text':
        texts.push(String(data.text ?? ''))
        break
      case 'at': {
        const qq = String(data.qq ?? '')
        if (qq && qq === String(selfId)) atSelf = true
        texts.push(qq === 'all' ? '@全体成员' : `@${data.name ?? qq}`)
        break
      }
      case 'image': {
        // 三个字段的语义同 record 段（见下面的注释）：
        //   file = OB11 编码 id，path = 本地路径，url = 可下载的地址
        // 优先 url（省一次落盘），其次 path，最后才退到 file。
        const url = String(data.url ?? '')
        const local = String(data.path ?? '')
        const ref = url || local || String(data.file ?? '')
        if (ref) images.push(ref)
        texts.push('[图片]')
        break
      }
      case 'face':
        texts.push('[表情]')
        break
      case 'mface':
        texts.push('[表情包]')
        break
      case 'record': {
        // ⚠ 三个字段的语义（NapCat 的 OB11 实现，**实测下载过**）：
        //   file = 文件名（如 a8f9a62d….amr），不是路径
        //   path = **本地 SILK 文件路径**（QQ 客户端存的原码；后缀 .amr 但其实是 SILK v3）
        //   url  = **QQ 官方下载地址**，下下来是 **AMR**（服务端已经转过码）
        //
        // ⚠⚠ 为什么 url 优先而不是 path：
        //   - path 里的 SILK：ffmpeg **解不了**（Unknown input format: 'silk'），
        //     硅基流动等 API 也直接收（实测 HTTP 500）→ 死路
        //   - url 下的 AMR：ffmpeg **能读**（amr_nb / 8000Hz）→ 转 PCM 没问题
        //   - 所以必须走 url。
        //
        // 以前只取 url ?? file → file 拿到的却是文件名 → 语音永远下载不下来。
        const url = String(data.url ?? '')
        const local = String(data.path ?? '')
        const fallback = String(data.file ?? '')
        const ref = url || local || fallback
        if (ref) records.push(ref)
        texts.push('[语音]')
        break
      }
      case 'video': {
        const url = String(data.url ?? '')
        const local = String(data.path ?? '')
        const ref = url || local || String(data.file ?? '')
        if (ref) videos.push(ref)
        texts.push('[视频]')
        break
      }
      case 'file':
        texts.push(`[文件 ${data.name ?? ''}]`)
        break
      case 'reply':
        replyTo = String(data.id ?? '')
        // 占位：真正的内容由桥侧调 get_msg 取回（见 index.js 的 fetchQuoted）
        texts.push('[引用了一条消息]')
        break
      case 'forward':
        texts.push('[合并转发]')
        break
      case 'json':
        texts.push('[卡片]')
        break
      default:
        // 不认识的段：留个痕迹，别静默丢
        if (type) texts.push(`[${type}]`)
        break
    }
  }

  return { text: texts.join(''), images, records, videos, atSelf, replyTo }
}

/**
 * 把 OneBot 事件归一。
 *
 * @param {any} raw            OneBot 上报的原始事件
 * @param {{ selfId?: string }} [opts]  兜底用的机器人 QQ（事件里没 self_id 时）
 * @returns {{ ok: false, why: string } | { ok: true, msg: NormalizedMessage }}
 */
export function normalizeEvent(raw, opts = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, why: '不是对象' }

  // 只认消息事件。通知（notice）、请求（request）、心跳（meta_event）一律不当消息。
  const postType = String(raw.post_type ?? '')
  if (postType && postType !== 'message') {
    return { ok: false, why: `非消息事件（post_type=${postType}）` }
  }

  const messageType = String(raw.message_type ?? '')
  const type = messageType === 'group' ? 'group' : (messageType === 'private' ? 'private' : '')
  if (!type) return { ok: false, why: `不认识的消息类型（message_type=${messageType || '(空)'}）` }

  const selfId = String(raw.self_id ?? opts.selfId ?? '')
  const userId = String(raw.user_id ?? raw.sender?.user_id ?? '')
  if (!userId) return { ok: false, why: '没有 user_id' }

  const groupId = type === 'group' ? String(raw.group_id ?? '') : ''
  if (type === 'group' && !groupId) return { ok: false, why: '群消息却没有 group_id' }

  const sender = raw.sender ?? {}
  const nickname = String(sender.nickname ?? '')
  // 群名片优先：群里大家认的是名片，不是 QQ 昵称
  const card = String(sender.card ?? '').trim()
  const speaker = card || nickname || userId
  const role = String(sender.role ?? '')

  const parsed = segmentsToText(raw.message, selfId)
  // 有的实现 message 是空的但 raw_message 有值（纯文本回退）
  let text = parsed.text
  if (!text.trim() && typeof raw.raw_message === 'string') {
    text = raw.raw_message
  }
  // 去掉首尾空白；全是空白就算空消息
  text = text.trim()

  return {
    ok: true,
    msg: {
      type,
      userId,
      selfId,
      groupId,
      /**
       * OneBot 的消息 id。
       *
       * ⚠ 语音转文字要用它：NapCat 的 `fetch_ptt_text` 收的是
       *   「这条消息的 id」，不是语音文件的 id。
       *   （QQ 官方能力，最稳的一条路。）
       */
      messageId: String(raw.message_id ?? ''),
      speaker,
      nickname,
      role,
      text,
      images: parsed.images,
      records: parsed.records,
      videos: parsed.videos,
      atSelf: parsed.atSelf,
      replyTo: parsed.replyTo,
      time: Number(raw.time) || Math.floor(Date.now() / 1000),
    },
  }
}

/**
 * 这条消息是不是机器人自己发的。
 *
 * 必须挡住：否则她回一句 → OneBot 上报 → 我们再转给她 → 她再回，
 * 无限循环，一次就能烧掉大量 token。
 *
 * 注意 sender 里的 user_id 与顶层 user_id 可能不一致，两个都比。
 *
 * @param {any} raw
 * @param {string} selfQQ
 * @returns {boolean}
 */
export function isSelfMessage(raw, selfQQ) {
  const self = String(selfQQ ?? '').trim()
  if (!self) return false
  const candidates = [
    raw?.user_id,
    raw?.sender?.user_id,
    raw?.sender?.qq,
  ].map((x) => String(x ?? '').trim()).filter(Boolean)
  return candidates.includes(self)
}
