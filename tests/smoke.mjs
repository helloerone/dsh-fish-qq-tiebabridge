/**
 * smoke.mjs —— 端到端冒烟（用假的 fish + 假的 OneBot，不需要真的那两个东西）
 *
 * 验证的是一条完整链路：
 *   OneBot 上报 → 插件 → POST 假fish/say → 拿到 herReply → 调假OneBot/send_group_msg
 *
 * 这是整个插件最该被测的一条路：中间任何一环断了，用户在 QQ 里就是「她不回」，
 * 而日志里看不出是哪一段。
 */

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// 用临时目录当 DSH_HOME，绝不碰真实数据
const HOME = join(tmpdir(), `fish-qq-test-${Date.now()}`)
mkdirSync(HOME, { recursive: true })
process.env.DSH_HOME = HOME
process.env.DSH_FISH_QQ_DATA = join(HOME, 'fish-qq-bridge')

let passed = 0
let failed = 0
const fails = []

async function t(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    fails.push({ name, err })
    console.log(`  ✗ ${name}`)
    console.log(`      ${err?.message ?? err}`)
  }
}

// ---------- 假的 fish ----------
const fishCalls = []
let fishReply = '我听见了。'
let fishStatus = 200

const fakeFish = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  if (url.pathname === '/whoami') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, plugin: 'dsh-fish', version: 'test', sessionId: 's-1' }))
    return
  }
  if (url.pathname === '/say' && req.method === 'POST') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    fishCalls.push(body)
    res.writeHead(fishStatus, { 'content-type': 'application/json' })
    if (fishStatus !== 200) {
      res.end(JSON.stringify({ ok: false, error: '假的失败' }))
      return
    }
    res.end(JSON.stringify({
      ok: true,
      herReply: fishReply,
      sessionId: 'sess-test',
      scene: body.scene ?? 'desk',
    }))
    return
  }
  res.writeHead(404); res.end('nope')
})

// ---------- 假的 OneBot ----------
const onebotCalls = []
let onebotFail = false

const fakeOnebot = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('utf8')
  let params = {}
  try { params = JSON.parse(raw || '{}') } catch { /* ignore */ }
  const action = url.pathname.replace(/^\//, '')
  onebotCalls.push({ action, params })

  res.writeHead(200, { 'content-type': 'application/json' })
  if (action === 'get_login_info') {
    res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 999, nickname: '机器人' } }))
    return
  }
  if (action === 'get_msg') {
    // 被引用的那条消息（供「读引用的对话」回查）
    res.end(JSON.stringify({
      status: 'ok', retcode: 0,
      data: {
        message_id: params.message_id,
        user_id: 20009,
        sender: { user_id: 20009, nickname: '老周', card: '周哥' },
        message: [{ type: 'text', data: { text: '周五晚上聚餐，谁来？' } }],
      },
    }))
    return
  }
  if (onebotFail) {
    res.end(JSON.stringify({ status: 'failed', retcode: 100, msg: '假失败' }))
    return
  }
  res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: 1 } }))
})

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

// ---------- 组装 ----------
let fishPort, onebotPort, bridgePort

async function setup() {
  fishPort = await listen(fakeFish)
  onebotPort = await listen(fakeOnebot)

  // 找两个空闲端口给插件
  bridgePort = await freePort()

  writeFileSync(join(HOME, 'fish-qq-bridge-config.json'), JSON.stringify({
    enabled: true,
    // 用 HTTP 上报模式测（冒烟里假 OneBot 只起 HTTP，没起 WS）
    onebotMode: 'http',
    listenHost: '127.0.0.1',
    listenPort: bridgePort,
    fishHost: '127.0.0.1',
    fishPort,
    onebotApi: `http://127.0.0.1:${onebotPort}`,
    onebotToken: '',
    onebotWs: '',
    ownerQQ: '10001',
    selfQQ: '999',
    groups: { allow: ['555'], requireAt: true, listenAfter: 2, listenSeconds: 60, keywords: ['鱼'], contextMessages: 3 },
    private: { enabled: true, room: 'channel' },
    // ⚠ 这里用的是**假 OneBot**（本地起的 http server），发出去不会到真 QQ。
    //   所以测试里**不能**开 dryRun —— 开了就验证不到「发回群」这一步了。
    //   dryRun 是给「连着真 NapCat 调试」用的（那时不想真的发到群里）。
    behavior: { fishTimeoutMs: 15000, maxReplyChars: 100, sendIntervalMs: 0, minIntervalMs: 0 },
    media: { image: false, speechToText: '', ffmpegPath: '', outboundImage: true, outboundImageWindowMs: 120000, outboundImageMax: 1 },
  }, null, 2), 'utf8')

  const mod = await import('../src/index.js')
  const fakeCtx = {
    get: () => undefined,
    effect: () => {},
    logger: { info() {}, warn() {}, error() {} },
  }
  mod.apply(fakeCtx)
  await sleep(400) // 等 HTTP 服务起来
}

async function freePort() {
  const s = createServer()
  const p = await listen(s)
  await new Promise((r) => s.close(r))
  return p
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** 直接往插件的 /onebot 打一条上报，模拟 NapCat。 */
async function postEvent(event) {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/onebot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: `127.0.0.1:${bridgePort}` },
    body: JSON.stringify(event),
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  return { status: r.status, json, text }
}

function groupEvent(over = {}) {
  return {
    post_type: 'message',
    message_type: 'group',
    self_id: 999,
    user_id: 10001,
    group_id: 555,
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'text', data: { text: ' 在吗' } },
    ],
    sender: { user_id: 10001, nickname: '老张', card: '张哥', role: 'member' },
    time: Math.floor(Date.now() / 1000),
    ...over,
  }
}

// ---------- 跑 ----------

console.log('\n=== 端到端冒烟（假 fish + 假 OneBot）===\n')

await setup()

await t('健康检查通', async () => {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/health`)
  assert.equal(r.status, 200)
  const j = await r.json()
  assert.equal(j.ok, true)
  assert.equal(j.enabled, true)
})

await t('自检能跑（会真的去连假 fish / 假 OneBot）', async () => {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/selfcheck`)
  const j = await r.json()
  assert.equal(j.ok, true, `自检有红项：${JSON.stringify(j.checks?.filter((c) => !c.ok))}`)
  const ids = j.checks.map((c) => c.id)
  for (const id of ['config', 'owner', 'self', 'fish', 'onebot', 'groups']) {
    assert.ok(ids.includes(id), `缺检查项 ${id}`)
  }
})

await t('群里 @ 她 → 转给 fish → 回复发回群', async () => {
  fishCalls.length = 0
  onebotCalls.length = 0
  fishReply = '我听见了。'

  const r = await postEvent(groupEvent())
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)

  // ① fish 收到了什么
  assert.equal(fishCalls.length, 1, '应该恰好调一次 /say')
  const sent = fishCalls[0]
  assert.equal(sent.scene, 'group', '必须带 scene:group')
  assert.equal(sent.speakerId, '10001', '必须带 speakerId')
  assert.equal(sent.owner, true, '是他说的，要标 owner')
  assert.equal(sent.channel, 'qq-group:555')

  // ② 回复有没有发回 QQ
  const send = onebotCalls.find((c) => c.action === 'send_group_msg')
  assert.ok(send, '应该调 send_group_msg')
  assert.equal(send.params.group_id, 555)
  assert.equal(send.params.message[0].data.text, '我听见了。')
})

await t('群里别人说话（没 @，窗口外）→ 不转', async () => {
  fishCalls.length = 0
  // 用一个没开过窗的群，避免被上一条测试的接听窗口影响
  await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ groups: { allow: ['555', '666'] } }),
  })
  const r = await postEvent(groupEvent({
    group_id: 666,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李', card: '' },
    message: [{ type: 'text', data: { text: '随便说说' } }],
  }))
  assert.equal(r.status, 200)
  assert.equal(fishCalls.length, 0, '没 @ 就不该转')
})

await t('@ 之后接着听：后面的普通消息也转', async () => {
  fishCalls.length = 0
  // 先在群 555 上 @ 一次，明确开窗（listenAfter=2），不依赖前面的测试
  await postEvent(groupEvent({ group_id: 555 }))
  assert.equal(fishCalls.length, 1, '@ 那次应该转')
  fishCalls.length = 0

  // 第一条普通消息（接听窗口内）
  await postEvent(groupEvent({
    group_id: 555,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [{ type: 'text', data: { text: '接着说一句' } }],
  }))
  assert.equal(fishCalls.length, 1, '接听窗口内应该转')
  assert.equal(fishCalls[0].owner, undefined, '别人说的不是 owner')

  // 第二条（配额 2，用完）
  await postEvent(groupEvent({
    group_id: 555,
    user_id: 20003,
    sender: { user_id: 20003, nickname: '小王' },
    message: [{ type: 'text', data: { text: '再来一句' } }],
  }))
  assert.equal(fishCalls.length, 2)

  // 第三条（超配额，不该转）
  await postEvent(groupEvent({
    group_id: 555,
    user_id: 20004,
    sender: { user_id: 20004, nickname: '小赵' },
    message: [{ type: 'text', data: { text: '还有一句' } }],
  }))
  assert.equal(fishCalls.length, 2, '接够了就不该再转')
})

await t('不在白名单的群 → 不转', async () => {
  fishCalls.length = 0
  await postEvent(groupEvent({ group_id: 888 }))
  assert.equal(fishCalls.length, 0)
})

await t('自己发的消息 → 不转（防循环）', async () => {
  fishCalls.length = 0
  await postEvent(groupEvent({
    user_id: 999,
    sender: { user_id: 999, nickname: '机器人' },
  }))
  assert.equal(fishCalls.length, 0, '挡住自己的消息，否则会无限循环')
})

await t('私聊主人 → 转，不标 guest', async () => {
  fishCalls.length = 0
  await postEvent({
    post_type: 'message',
    message_type: 'private',
    self_id: 999,
    user_id: 10001,
    message: [{ type: 'text', data: { text: '我回来了' } }],
    sender: { nickname: '我' },
  })
  assert.equal(fishCalls.length, 1)
  assert.equal(fishCalls[0].scene, 'private')
  assert.equal(fishCalls[0].guest, undefined)
})

await t('私聊陌生人 → 标 guest', async () => {
  fishCalls.length = 0
  await postEvent({
    post_type: 'message',
    message_type: 'private',
    self_id: 999,
    user_id: 777,
    message: [{ type: 'text', data: { text: '你好' } }],
    sender: { nickname: '路人' },
  })
  assert.equal(fishCalls.length, 1)
  assert.equal(fishCalls[0].guest, true, '不是主人私聊不能算他来过')
})

await t('fish 挂了 → 不崩，记失败', async () => {
  fishStatus = 500
  const r = await postEvent(groupEvent({ group_id: 555 }))
  fishStatus = 200
  assert.equal(r.status, 200, '插件本身不该崩')
  assert.equal(r.json.ok, false, '但要如实报告失败')
})

await t('长回复会被分段发', async () => {
  fishCalls.length = 0
  onebotCalls.length = 0
  // maxReplyChars=100，给 250 字
  fishReply = '这是一句比较长的话。'.repeat(25)
  await postEvent(groupEvent({ group_id: 555 }))
  const sends = onebotCalls.filter((c) => c.action === 'send_group_msg')
  assert.ok(sends.length > 1, `应该分成多段，实际 ${sends.length} 段`)
  const joined = sends.map((s) => s.params.message[0].data.text).join('')
  assert.equal(joined.length, fishReply.length, '分段后总长度应保持一致')
})

await t('状态页能看', async () => {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/state`)
  const j = await r.json()
  assert.equal(j.ok, true)
  assert.ok(j.stats.received > 0, '应该记到收过消息')
  assert.ok(Array.isArray(j.recent))
})

await t('浏览器来源被挡', async () => {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/state`, {
    headers: { origin: 'http://evil.example' },
  })
  assert.equal(r.status, 403)
})

console.log('\n=== 唤醒词 + 上文 + 出站图片 ===\n')

// 新场景要用几个不同的群（免得互相干扰接听窗口），先加进白名单
await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ groups: { allow: ['555', '777', '792', '888', '889', '890', '891'] } }),
})

await t('命中唤醒词（不用 @）→ 转给 fish', async () => {
  fishCalls.length = 0
  await postEvent(groupEvent({
    group_id: 777,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [{ type: 'text', data: { text: '鱼，帮我看看这个' } }],
  }))
  assert.equal(fishCalls.length, 1, '命中「鱼」应该唤醒')
  assert.equal(fishCalls[0].scene, 'group')
  assert.equal(fishCalls[0].owner, undefined, '小李说的，不是 owner')
})

await t('没 @ 也没唤醒词 → 不转', async () => {
  fishCalls.length = 0
  // 用一个**全新的群** —— 免得被上一个测试开的接听窗口带进来
  await postEvent(groupEvent({
    group_id: 792,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [{ type: 'text', data: { text: '随便聊聊' } }],
  }))
  assert.equal(fishCalls.length, 0, '不该转')
})

await t('唤醒时带上文（刚才的对话）', async () => {
  fishCalls.length = 0
  const G = 888
  // 先让群里聊两句（不唤醒）
  await postEvent(groupEvent({
    group_id: G, user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [{ type: 'text', data: { text: '这个链接打不开' } }],
  }))
  await postEvent(groupEvent({
    group_id: G, user_id: 20003,
    sender: { user_id: 20003, nickname: '老王' },
    message: [{ type: 'text', data: { text: '我也是' } }],
  }))
  assert.equal(fishCalls.length, 0, '前面两句不该转')

  // 再唤醒一次 → 应带上上文
  await postEvent(groupEvent({
    group_id: G, user_id: 20004,
    sender: { user_id: 20004, nickname: '小鱼' },
    message: [{ type: 'text', data: { text: '鱼，你们说的链接是哪个' } }],
  }))
  assert.equal(fishCalls.length, 1, '唤醒词应该转')
  const text = fishCalls[0].text
  assert.ok(text.includes('刚才的对话'), `应带上文标记：${text}`)
  assert.ok(text.includes('这个链接打不开'), `上文里应有小李那句：${text}`)
  assert.ok(text.includes('我也是'), `上文里应有老王那句：${text}`)
  assert.ok(text.includes('你们说的链接是哪个'), `应带上当前这句：${text}`)
})

await t('⚠ 上文不污染认人（owner 仍按当前这条算）', async () => {
  fishCalls.length = 0
  const G = 889
  // 先让**主人自己**说一句（不唤醒）
  await postEvent(groupEvent({
    group_id: G, user_id: 10001,
    sender: { user_id: 10001, nickname: '老张', card: '张哥' },
    message: [{ type: 'text', data: { text: '我刚查了一下那个链接' } }],
  }))
  // 群友唤醒
  await postEvent(groupEvent({
    group_id: G, user_id: 20005,
    sender: { user_id: 20005, nickname: '小陈' },
    message: [{ type: 'text', data: { text: '鱼，他查到啥了' } }],
  }))
  assert.equal(fishCalls.length, 1)
  const body = fishCalls[0]
  assert.equal(body.owner, undefined, '当前这条是群友说的 → 不能标 owner')
  assert.ok(body.text.includes('我刚查了一下那个链接'), '上文里应该有主人那句话')
  assert.ok(!/owner/i.test(body.text), '正文里不该出现 owner 语义')
})

await t('接着听的后续条不带上文（不刷屏）', async () => {
  fishCalls.length = 0
  const G = 890
  // 先让群里聊一句（不唤醒）→ 缓冲里才有上文
  await postEvent(groupEvent({
    group_id: G, user_id: 20008,
    sender: { user_id: 20008, nickname: '小郑' },
    message: [{ type: 'text', data: { text: '你们在聊啥' } }],
  }))
  // 唤醒一次（带上文）
  await postEvent(groupEvent({
    group_id: G, user_id: 20006,
    sender: { user_id: 20006, nickname: '小周' },
    message: [{ type: 'text', data: { text: '鱼，在吗' } }],
  }))
  assert.equal(fishCalls.length, 1)
  assert.ok(fishCalls[0].text.includes('刚才的对话'), '唤醒那条应带上文')

  // 接着听窗口内的普通消息 → 不应再带上文
  fishCalls.length = 0
  await postEvent(groupEvent({
    group_id: G, user_id: 20006,
    sender: { user_id: 20006, nickname: '小周' },
    message: [{ type: 'text', data: { text: '补充一句' } }],
  }))
  assert.equal(fishCalls.length, 1, '接听窗口内应该转')
  assert.ok(!fishCalls[0].text.includes('刚才的对话'), '接着听那条不该再带上文')
})

await t('出站图片：她正文里的 markdown 图 → 发 image 段', async () => {
  onebotCalls.length = 0
  // 造一张真存在的图（在允许目录里）
  const imgsDir = join(HOME, 'cache', 'images')
  mkdirSync(imgsDir, { recursive: true })
  const png = join(imgsDir, 'out-test.png')
  writeFileSync(png, 'fake')
  fishReply = `画好了 ![图](${png.replace(/\\/g, '/')})`

  await postEvent(groupEvent({
    group_id: 891, user_id: 20007,
    sender: { user_id: 20007, nickname: '小吴' },
    message: [{ type: 'text', data: { text: '鱼，画个东西' } }],
  }))

  const imgSend = onebotCalls.find((c) =>
    c.action === 'send_group_msg'
    && c.params.message?.some((m) => m.type === 'image'))
  assert.ok(imgSend, `应该发出 image 段，实际动作：${JSON.stringify(onebotCalls.map((c) => c.action))}`)
  const seg = imgSend.params.message.find((m) => m.type === 'image')
  assert.ok(seg.data.file.includes('out-test.png'), seg.data.file)
  fishReply = '我听见了。'
})

await t('dryRun 开关存在且默认关（连真 NapCat 调试时用）', async () => {
  const r = await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`)
  const j = await r.json()
  assert.equal(j.config.behavior.dryRun, false, '默认不该是演练模式')
  // ⚠ 本测试里的 OneBot 是**假的**（本地 http server），发出去到不了真 QQ。
  //   真要连着真 NapCat 调试又不想发到群里，就把这个开关打开。
})

await t('引用消息 → 回查原文带给她（get_msg）', async () => {
  fishCalls.length = 0
  onebotCalls.length = 0
  await postEvent(groupEvent({
    group_id: 555,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [
      { type: 'reply', data: { id: '12345' } },
      { type: 'text', data: { text: ' 鱼，这个算我吗' } },
    ],
  }))
  assert.equal(fishCalls.length, 1, '应该转')
  // 桥侧回查了被引用那条
  assert.ok(onebotCalls.some((c) => c.action === 'get_msg'), '应调 get_msg 回查引用')
  const text = fishCalls[0].text
  assert.ok(text.includes('周五晚上聚餐'), `正文应含引用原文：${text}`)
  assert.ok(text.includes('周哥'), `引用块要标明是谁的话：${text}`)
  assert.equal(fishCalls[0].owner, undefined, '小李引用 ≠ owner')
})

await t('引用回查关掉（fetchReplied=false）→ 只留占位不查', async () => {
  fishCalls.length = 0
  onebotCalls.length = 0
  await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ behavior: { fetchReplied: false } }),
  })
  await postEvent(groupEvent({
    group_id: 555,
    user_id: 20002,
    sender: { user_id: 20002, nickname: '小李' },
    message: [
      { type: 'reply', data: { id: '12345' } },
      { type: 'text', data: { text: ' 鱼，这条能看到吗' } },
    ],
  }))
  assert.equal(fishCalls.length, 1, '还是要转的')
  assert.ok(!onebotCalls.some((c) => c.action === 'get_msg'), '关掉就不该回查')
  assert.match(fishCalls[0].text, /引用了一条消息/, '正文保留占位')
  // 恢复默认
  await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ behavior: { fetchReplied: true } }),
  })
})

await t('总开关关掉后不上报', async () => {
  // 关掉
  await fetch(`http://127.0.0.1:${bridgePort}/dsh-fish-qq/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  })
  fishCalls.length = 0
  const r = await postEvent(groupEvent())
  assert.equal(fishCalls.length, 0, '关着就不该转发')
  assert.match(JSON.stringify(r.json), /总开关/)
})

// ---------- 收尾 ----------
fakeFish.close()
fakeOnebot.close()
try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) {
  console.log('\n失败项：')
  for (const f of fails) console.log(`  - ${f.name}\n    ${f.err?.stack ?? f.err}`)
  process.exit(1)
}
process.exit(0)
