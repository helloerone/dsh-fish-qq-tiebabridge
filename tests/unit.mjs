/**
 * unit.mjs —— 纯函数单测（不需要网络、不需要 NapCat、不需要 DSH）
 *
 * 重点盯着「认人」那几条：一条错了，她的记忆就会被污染。
 */

import assert from 'node:assert/strict'
import { normalize, DEFAULTS, merge } from '../src/core/config.js'
import { segmentsToText, normalizeEvent, isSelfMessage } from '../src/onebot/events.js'
import { toSayBody, shouldForward, groupChannel, privateChannel } from '../src/fish/fields.js'
import { splitLongText } from '../src/onebot/api.js'
import { createListenBook } from '../src/core/listen.js'
import { browserGuard, hostOk, markHostRoute, isHostRoute, sameOriginOk } from '../src/core/http.js'

let passed = 0
let failed = 0
const fails = []

function t(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    fails.push({ name, err })
    console.log(`  ✗ ${name}`)
    console.log(`      ${err?.message ?? err}`)
  }
}

console.log('\n=== 配置归一 ===')

t('默认值：总开关关、群白名单空', () => {
  const c = normalize({})
  assert.equal(c.enabled, false)
  assert.deepEqual(c.groups.allow, [])
})

t('端口夹在合法范围', () => {
  const c = normalize({ listenPort: 999999 })
  assert.equal(c.listenPort, 65535)
  const c2 = normalize({ listenPort: -5 })
  assert.equal(c2.listenPort, 1)
})

t('群白名单去空去重', () => {
  const c = normalize({ groups: { allow: ['123', '', '123', ' 456 ', null] } })
  assert.deepEqual(c.groups.allow, ['123', '456'])
})

t('ownerQQ 不猜：空就是空', () => {
  assert.equal(normalize({}).ownerQQ, '')
  assert.equal(normalize({ ownerQQ: '10001' }).ownerQQ, '10001')
})

t('私有字段用默认值补齐', () => {
  const c = normalize({ listenPort: 1234 })
  assert.equal(c.fishPort, DEFAULTS.fishPort)
  assert.equal(c.behavior.fishTimeoutMs, DEFAULTS.behavior.fishTimeoutMs)
})

console.log('\n=== OneBot 消息段解析 ===')

t('text + at → 拼接', () => {
  const r = segmentsToText([
    { type: 'text', data: { text: '你好 ' } },
    { type: 'at', data: { qq: '999', name: '小明' } },
  ], '999')
  assert.equal(r.text, '你好 @小明')
  assert.equal(r.atSelf, true)
})

t('@别人 不算 atSelf', () => {
  const r = segmentsToText([{ type: 'at', data: { qq: '888' } }], '999')
  assert.equal(r.atSelf, false)
})

t('@全体成员 不算 atSelf', () => {
  const r = segmentsToText([{ type: 'at', data: { qq: 'all' } }], '999')
  assert.equal(r.atSelf, false)
  assert.equal(r.text, '@全体成员')
})

t('图片收进 images 并留占位', () => {
  const r = segmentsToText([
    { type: 'image', data: { url: 'http://a/1.png' } },
    { type: 'text', data: { text: '看图' } },
  ], '999')
  assert.deepEqual(r.images, ['http://a/1.png'])
  assert.equal(r.text, '[图片]看图')
})

t('reply 段抽出 id + 留占位', () => {
  const r = segmentsToText([{ type: 'reply', data: { id: '42' } }], '999')
  assert.equal(r.replyTo, '42')
  assert.match(r.text, /引用了一条消息/)
})

t('未知段留痕迹，不静默丢', () => {
  const r = segmentsToText([{ type: 'weird', data: {} }], '999')
  assert.match(r.text, /\[weird\]/)
})

console.log('\n=== 事件归一 ===')

const groupEvent = {
  post_type: 'message',
  message_type: 'group',
  sub_type: 'normal',
  self_id: 999,
  user_id: 10001,
  group_id: 555,
  message: [
    { type: 'at', data: { qq: '999' } },
    { type: 'text', data: { text: ' 你好呀 ' } },
  ],
  sender: { user_id: 10001, nickname: '老张', card: '张哥', role: 'member' },
  time: 1700000000,
}

t('群消息归一：群名片优先', () => {
  const r = normalizeEvent(groupEvent)
  assert.equal(r.ok, true)
  assert.equal(r.msg.type, 'group')
  assert.equal(r.msg.speaker, '张哥')
  assert.equal(r.msg.nickname, '老张')
  assert.equal(r.msg.userId, '10001')
  assert.equal(r.msg.groupId, '555')
  assert.equal(r.msg.atSelf, true)
  assert.equal(r.msg.text, '@999 你好呀')
})

t('群名片空时回退昵称', () => {
  const r = normalizeEvent({ ...groupEvent, sender: { user_id: 1, nickname: '昵称', card: '' } })
  assert.equal(r.msg.speaker, '昵称')
})

t('非消息事件被拒', () => {
  const r = normalizeEvent({ post_type: 'notice', notice_type: 'group_recall' })
  assert.equal(r.ok, false)
})

t('群消息没 group_id 被拒', () => {
  const r = normalizeEvent({ post_type: 'message', message_type: 'group', user_id: 1 })
  assert.equal(r.ok, false)
})

t('私聊归一', () => {
  const r = normalizeEvent({
    post_type: 'message', message_type: 'private', self_id: 999, user_id: 10001,
    message: [{ type: 'text', data: { text: '在吗' } }],
    sender: { nickname: '老张' },
  })
  assert.equal(r.msg.type, 'private')
  assert.equal(r.msg.groupId, '')
  assert.equal(r.msg.speaker, '老张')
})

console.log('\n=== ⚠ 认人关键（错了会污染记忆）===')

t('群消息必须带 scene:group', () => {
  const r = normalizeEvent(groupEvent)
  const { body } = toSayBody(r.msg, { ownerQQ: '10001' })
  assert.equal(body.scene, 'group', '不传 scene 群里所有人都会变成他')
})

t('群消息必须带 speakerId', () => {
  const r = normalizeEvent(groupEvent)
  const { body } = toSayBody(r.msg, { ownerQQ: '10001' })
  assert.equal(body.speakerId, '10001', '没有 speakerId 就只能按名字认人，改名就拆成两个')
})

t('群里是他 → owner:true', () => {
  const r = normalizeEvent(groupEvent)
  const { body } = toSayBody(r.msg, { ownerQQ: '10001' })
  assert.equal(body.owner, true)
})

t('群里是别人 → 不带 owner', () => {
  const r = normalizeEvent(groupEvent)
  const { body } = toSayBody(r.msg, { ownerQQ: '999999' })
  assert.equal(body.owner, undefined, '别人的话绝不能标成 owner')
})

t('ownerQQ 为空 → 谁都不算他', () => {
  const r = normalizeEvent(groupEvent)
  const { body } = toSayBody(r.msg, { ownerQQ: '' })
  assert.equal(body.owner, undefined)
})

t('同一群号 → 同一间房', () => {
  const a = toSayBody(normalizeEvent(groupEvent).msg, {}).body
  const b = toSayBody(normalizeEvent({ ...groupEvent, user_id: 20002 }).msg, {}).body
  assert.equal(a.channel, b.channel, '同一个群必须落进同一间房')
  assert.equal(a.channel, groupChannel('555'))
})

t('不同群 → 不同房', () => {
  const a = toSayBody(normalizeEvent(groupEvent).msg, {}).body
  const b = toSayBody(normalizeEvent({ ...groupEvent, group_id: 666 }).msg, {}).body
  assert.notEqual(a.channel, b.channel)
})

t('私聊陌生人 → guest:true', () => {
  const r = normalizeEvent({
    post_type: 'message', message_type: 'private', self_id: 999, user_id: 777,
    message: [{ type: 'text', data: { text: '你好' } }],
    sender: { nickname: '路人' },
  })
  const { body } = toSayBody(r.msg, { ownerQQ: '10001', privateRoom: 'channel' })
  assert.equal(body.guest, true, '不是主人私聊，不能算他来过')
  assert.equal(body.room, 'channel')
})

t('私聊是主人 → 不标 guest', () => {
  const r = normalizeEvent({
    post_type: 'message', message_type: 'private', self_id: 999, user_id: 10001,
    message: [{ type: 'text', data: { text: '我' } }],
    sender: { nickname: '我' },
  })
  const { body } = toSayBody(r.msg, { ownerQQ: '10001', privateRoom: 'channel' })
  assert.equal(body.guest, undefined)
})

t('空消息不转', () => {
  const r = normalizeEvent({
    post_type: 'message', message_type: 'group', self_id: 999, user_id: 1, group_id: 2,
    message: [{ type: 'text', data: { text: '   ' } }],
    sender: { nickname: 'x' },
  })
  const { skip } = toSayBody(r.msg, {})
  assert.equal(skip, '空消息')
})

console.log('\n=== 自消息防循环 ===')

t('自己发的被认出来', () => {
  assert.equal(isSelfMessage({ user_id: 999, sender: { user_id: 999 } }, '999'), true)
})

t('别人的不算', () => {
  assert.equal(isSelfMessage({ user_id: 1, sender: { user_id: 1 } }, '999'), false)
})

t('selfQQ 为空时不误杀', () => {
  assert.equal(isSelfMessage({ user_id: 999 }, ''), false, '没配 selfQQ 就不能乱挡')
})

console.log('\n=== 群控闸门 ===')

t('群白名单为空 → 一个群都不接', () => {
  const r = normalizeEvent(groupEvent)
  const g = shouldForward(r.msg, normalize({}))
  assert.equal(g.forward, false)
  assert.match(g.why, /白名单为空/)
})

t('群不在白名单 → 不接', () => {
  const r = normalizeEvent(groupEvent)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['999'] } }))
  assert.equal(g.forward, false)
})

t('群在白名单但没 @ → 不接', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: '随便说说' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'] } }))
  assert.equal(g.forward, false)
  assert.match(g.why, /没 @/)
})

t('群在白名单且 @ 了 → 接', () => {
  const r = normalizeEvent(groupEvent)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'] } }))
  assert.equal(g.forward, true)
  assert.equal(g.wake, 'at')
})

t('requireAt 关掉 → 不 @ 也接', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: '随便说说' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'], requireAt: false } }))
  assert.equal(g.forward, true)
})

console.log('\n=== 唤醒词 ===')

t('命中唤醒词 → 接（不用 @）', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: '鱼，在吗' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'], keywords: ['鱼'] } }))
  assert.equal(g.forward, true)
  assert.equal(g.wake, 'keyword')
  assert.match(g.why, /唤醒词/)
})

t('唤醒词全半角都认', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: 'ai 来一下' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'], keywords: ['ＡＩ'] } }))
  assert.equal(g.forward, true)
})

t('唤醒词不分大小写', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: 'AI 来一下' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'], keywords: ['ai'] } }))
  assert.equal(g.forward, true)
})

t('没命中唤醒词 → 不接', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: '随便说说' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'], keywords: ['鱼'] } }))
  assert.equal(g.forward, false)
})

t('唤醒词为空 → 仍然只认 @', () => {
  const ev = { ...groupEvent, message: [{ type: 'text', data: { text: '随便说说' } }] }
  const r = normalizeEvent(ev)
  const g = shouldForward(r.msg, normalize({ groups: { allow: ['555'] } }))
  assert.equal(g.forward, false)
})

console.log('\n=== ⚠ 上文拼接不能污染认人 ===')

t('带上文时 owner 标记不变（主人）', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, { ownerQQ: '10001', contextText: '（群里刚才的对话）\n老张：天气不错' })
  assert.equal(m.body.owner, true, '主人说的话仍要标 owner')
  assert.ok(m.body.text.includes('刚才的对话'), m.body.text)
})

t('带上文时标明「是谁在说」（别让指代落空）', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, { ownerQQ: '10001', contextText: '（群里刚才的对话）\n老张：天气不错' })
  // 说话人名字必须出现在正文里 —— 否则「那个链接」指哪句她不知道
  assert.ok(m.body.text.includes(r.msg.speaker), m.body.text)
  assert.ok(m.body.text.includes('说：'), m.body.text)
})

t('带上文时 owner 标记不变（群友）', () => {
  const ev = { ...groupEvent, user_id: 20002 }
  const r = normalizeEvent(ev)
  const m = toSayBody(r.msg, { ownerQQ: '10001', contextText: '老张：天气不错' })
  assert.equal(m.body.owner, undefined, '群友的话不能被上文带成 owner')
})

t('带上文时 speakerId / scene 不变', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, { ownerQQ: '10001', contextText: '老张：天气不错' })
  assert.equal(m.body.speakerId, r.msg.userId)
  assert.equal(m.body.scene, 'group')
})

t('⚠ 上文里不出现 owner 语义（认人铁律）', () => {
  const r = normalizeEvent(groupEvent)
  const ctx = '（群里刚才的对话）\n<主人昵称>：我说一句\n——以上是刚才的对话——'
  const m = toSayBody(r.msg, { ownerQQ: '10001', contextText: ctx })
  assert.ok(!/owner/i.test(m.body.text), m.body.text)
})

t('不带上文时正文原样', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, { ownerQQ: '10001' })
  assert.equal(m.body.text, r.msg.text)
})

console.log('\n=== 引用回查（quotedText）===')

t('引用块拼在正文里，标明是谁的话', () => {
  const r = normalizeEvent(groupEvent)
  const q = '（他引用了之前的一条消息）\n老王：周五聚餐\n——以上是那条被引用的话——'
  const m = toSayBody(r.msg, { ownerQQ: '10001', quotedText: q })
  assert.ok(m.body.text.includes('周五聚餐'), m.body.text)
  assert.ok(m.body.text.includes('现在 张哥 说：'), `当前句要标明说话人（card 优先）：${m.body.text}`)
})

t('⚠ 引用块不污染认人（owner 仍按当前这条）', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, {
    ownerQQ: '20002', // 主人是别人，当前这条是老张说的
    quotedText: '（他引用了之前的一条消息）\n<主人昵称>：我说的话\n——以上是那条被引用的话——',
  })
  assert.equal(m.body.owner, undefined, '引用里出现主人名字也不算 owner')
  assert.ok(!/owner/i.test(m.body.text), m.body.text)
})

t('上下文 + 引用同时存在 → 顺序：上文 → 引用 → 当前句', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, {
    ownerQQ: '10001',
    contextText: '（群里刚才的对话）\n老李：上午的话\n——以上是刚才的对话——',
    quotedText: '（他引用了之前的一条消息）\n老王：更早的话\n——以上是那条被引用的话——',
  })
  const t1 = m.body.text.indexOf('上午的话')
  const t2 = m.body.text.indexOf('更早的话')
  const t3 = m.body.text.indexOf('现在 ')
  assert.ok(t1 >= 0 && t1 < t2, '上文应在引用之前')
  assert.ok(t2 < t3, '引用应在当前句之前')
})

t('只有引用没有上文 → 也带「现在 X 说」', () => {
  const r = normalizeEvent(groupEvent)
  const m = toSayBody(r.msg, { ownerQQ: '10001', quotedText: '（引用）老王：x' })
  assert.ok(m.body.text.includes('现在 张哥 说：'), m.body.text)
})

console.log('\n=== 接着听 ===')

t('@ 之后开窗，消耗配额', () => {
  const b = createListenBook()
  b.open('qq-group:1', { after: 2, seconds: 60 })
  assert.equal(b.peek('qq-group:1').open, true)
  b.consume('qq-group:1')
  assert.equal(b.peek('qq-group:1').left, 1)
  b.consume('qq-group:1')
  assert.equal(b.peek('qq-group:1').open, false, '接够了就停')
})

t('不同群互不影响', () => {
  const b = createListenBook()
  b.open('qq-group:1', { after: 5, seconds: 60 })
  assert.equal(b.peek('qq-group:2').open, false)
})

t('after=0 → 不开窗', () => {
  const b = createListenBook()
  const r = b.open('qq-group:1', { after: 0, seconds: 60 })
  assert.equal(r.opened, false)
  assert.equal(b.peek('qq-group:1').open, false)
})

console.log('\n=== 长文本分段 ===')

t('短文本不切', () => {
  assert.deepEqual(splitLongText('短', 100), ['短'])
})

t('长文本按自然断点切', () => {
  const s = '第一句话。'.repeat(50)
  const parts = splitLongText(s, 100)
  assert.ok(parts.length > 1)
  for (const p of parts) assert.ok(p.length <= 100, `段太长：${p.length}`)
  assert.equal(parts.join(''), s, '拼回去应该和原文一致')
})

t('没有断点时硬切', () => {
  const s = 'a'.repeat(250)
  const parts = splitLongText(s, 100)
  assert.equal(parts.length, 3)
  assert.equal(parts.join(''), s)
})

console.log('\\n=== 宿主同源路由的闸 ===')

t('宿主同源路由：带 Origin 也放行（浏览器同源 POST 会带 Origin）', () => {
  const req = { headers: { origin: 'http://127.0.0.1:51355', host: '127.0.0.1:51355' } }
  markHostRoute(req)
  const g = browserGuard(req)
  assert.equal(g.blocked, false, '宿主同源不该被浏览器闸挡：' + g.why)
})

t('自建端口：带 Origin 一律挡（跨站网页不许碰）', () => {
  const req = { headers: { origin: 'http://evil.example', host: '127.0.0.1:17892' } }
  const g = browserGuard(req)
  assert.equal(g.blocked, true)
})

t('宿主同源路由：Origin 的 host 必须等于 Host', () => {
  const good = { headers: { origin: 'http://127.0.0.1:51355', host: '127.0.0.1:51355' } }
  markHostRoute(good)
  assert.equal(sameOriginOk(good), true)

  const bad = { headers: { origin: 'http://evil.example', host: '127.0.0.1:51355' } }
  markHostRoute(bad)
  assert.equal(sameOriginOk(bad), false, '别的网站不能借宿主路由改配置')
})

t('没有 Origin 头时 sameOriginOk 放行（curl / 服务端调用）', () => {
  assert.equal(sameOriginOk({ headers: { host: '127.0.0.1:51355' } }), true)
})

t('isHostRoute 只认打过标记的请求', () => {
  assert.equal(isHostRoute({ headers: {} }), false)
  const req = { headers: {} }
  markHostRoute(req)
  assert.equal(isHostRoute(req), true)
})

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) {
  console.log('\n失败项：')
  for (const f of fails) console.log(`  - ${f.name}\n    ${f.err?.stack ?? f.err}`)
  process.exit(1)
}
