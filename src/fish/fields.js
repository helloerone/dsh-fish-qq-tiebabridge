/**
 * fields.js —— 内部消息 → fish /say 的字段
 *
 * ## 这一层为什么是独立的
 *
 * 认人对不对，全押在这个文件上。dsh-fish 的 AGENTS.md §7.2 写明：
 *
 *   > 群里三个人的话在她看来跟一个人连说三句一模一样，
 *   > 她会把三个人的观点拼成一个「他」。
 *
 * 而判据只有两条：
 *   ① `scene:'group'` 必须显式传（不传 = 私聊 = 群里所有人变你）
 *   ② `speakerId` 必须带（只给名字，改名就拆成两个人）
 *
 * 所以这里每条规则都对应作者文档里的一句话，不是我的发明。
 */

import { matchKeyword, stripAtMarks } from '../core/buffer.js'

/** 群频道键：同一个群号 = 同一间房。 */
export function groupChannel(groupId) {
  return `qq-group:${String(groupId ?? '').trim()}`
}

/** 私聊频道键：每人一间。 */
export function privateChannel(userId) {
  return `qq-private:${String(userId ?? '').trim()}`
}

/**
 * 内部消息 → fish 的 /say body。
 *
 * @param {import('../onebot/events.js').NormalizedMessage} msg
 * @param {{ ownerQQ?: string, privateRoom?: 'house'|'channel', contextText?: string, quotedText?: string }} [opts]
 *        contextText：唤醒时带的上文（已拼好的文本）。**只作为正文的一段**，
 *        不带任何 owner 语义 —— 它会被 fish 当成「群友说的话」收，
 *        不会进「他来找过你」的账。
 *        quotedText：被引用那条消息的原文（同样只是正文文本，不动 owner）。
 * @returns {{ body: any, skip: string }}
 *        skip 非空 = 不该转（空消息之类），body 无意义
 */
export function toSayBody(msg, opts = {}) {
  const ownerQQ = String(opts.ownerQQ ?? '').trim()
  const privateRoom = opts.privateRoom === 'house' ? 'house' : 'channel'

  if (!msg || !msg.text) {
    return { body: null, skip: '空消息' }
  }

  const isGroup = msg.type === 'group'
  const isOwner = Boolean(ownerQQ) && String(msg.userId) === ownerQQ

  /** @type {any} */
  const body = {
    text: msg.text,
    scene: isGroup ? 'group' : 'private',
    channel: isGroup ? groupChannel(msg.groupId) : privateChannel(msg.userId),
    speaker: msg.speaker,
    speakerId: msg.userId,
    title: isGroup ? `QQ群 ${msg.groupId}` : `QQ ${msg.speaker}`,
  }

  if (isGroup) {
    // ⚠ 群里只有桥明确标 owner:true 才算他本人。
    //   不传 = 群友（fish 的规矩，不是我们保守）。
    if (isOwner) body.owner = true
  } else {
    // 私聊：默认就是他（fish 的行为），但如果不是 ownerQQ，
    // 说明是别人私聊机器人 —— 按外客处理，不算他来过。
    if (!isOwner) {
      body.guest = true
      if (privateRoom === 'channel') body.room = 'channel'
    }
  }

  // 图片：fish 只收一张 base64，这里先只标记，不塞 raw URL
  // （fish 的 image 字段要 base64，URL 它不认；真需要时由上层下载再转）
  if (Array.isArray(msg.images) && msg.images.length) {
    body.imageUrls = msg.images.slice(0, 4)
  }

  // ---- 上文（唤醒时带）----
  //
  // ⚠ **认人铁律**：上文只是正文里的一段文本，**不带任何 owner 语义**。
  //   fish 会把整条当「群友说的话」收（foreign）→ 不进「他来找过你」的账、
  //   不涨轮数、不会被记成他本人。
  //   上下文里**可以**有主人说过的话（用户明确要求），但那只是「别人转述的群聊内容」，
  //   不是「他现在在跟你说话」。
  //
  //   → 所以：**只**改 body.text，**绝不碰** body.owner / body.guest / body.scene / body.speakerId。
  const contextText = String(opts.contextText ?? '').trim()
  // ---- 引用（他这条是引用了之前一句话说的）----
  //   同样是正文里的一段文本，不动 owner 语义（认人铁律同上）。
  const quotedText = String(opts.quotedText ?? '').trim()
  if (contextText || quotedText) {
    // ⚠ 前缀要**标明是谁在说**：
    //   fish 自己会在整段正文前加「某某在群里说：」，若这里再写「现在有人说：」，
    //   就成了「路人丙在群里说：现在有人说：xxx」—— 双重前缀，
    //   她会分不清「那个链接」指的是上文哪一句（真机演练见过这个毛病）。
    //   标明说话人后，指代才有落点。
    const who = String(msg.speaker ?? '').trim() || '某人'
    const blocks = []
    if (contextText) blocks.push(contextText)
    if (quotedText) blocks.push(quotedText)
    body.text = `${blocks.join('\n\n')}\n\n现在 ${who} 说：${body.text}`
  }

  return { body, skip: '' }
}

/**
 * 判断这条群消息该不该转发。
 *
 * 规则按配置：
 *   - 群白名单：不在名单里的群一律不转（空名单 = 不接任何群）
 *   - 唤醒条件：**@ 她** 或 **命中唤醒词**（任一即可）
 *   - 被 @ 之后的「接着听」由 core/listen.js 管，不在这里
 *
 * @param {import('../onebot/events.js').NormalizedMessage} msg
 * @param {any} config
 * @returns {{ forward: boolean, why: string, wake?: 'at'|'keyword'|'' }}
 */
export function shouldForward(msg, config) {
  if (msg.type === 'private') {
    return config.private?.enabled !== false
      ? { forward: true, why: '私聊', wake: '' }
      : { forward: false, why: '私聊已关闭', wake: '' }
  }

  // 群
  const allow = Array.isArray(config.groups?.allow) ? config.groups.allow : []
  if (!allow.length) {
    return { forward: false, why: '群白名单为空（一个群都不接）', wake: '' }
  }
  if (!allow.includes(String(msg.groupId))) {
    return { forward: false, why: `群 ${msg.groupId} 不在白名单`, wake: '' }
  }

  // ---- 唤醒：@ 她 或 命中唤醒词 ----
  const at = Boolean(msg.atSelf)
  if (at) {
    return { forward: true, why: '群里 @ 她', wake: 'at' }
  }
  // 关键词：去掉 @ 标记再匹配（`@小肥鱼` 不该因为「小肥鱼」也算一次命中）
  const kw = matchKeyword(stripAtMarks(msg.text), config.groups?.keywords)
  if (kw.hit) {
    return { forward: true, why: `命中唤醒词「${kw.word}」`, wake: 'keyword' }
  }
  if (config.groups?.requireAt === false) {
    return { forward: true, why: '群里不要求 @', wake: '' }
  }
  return { forward: false, why: '群里没 @ 她，也没命中唤醒词', wake: '' }
}
