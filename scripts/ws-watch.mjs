/**
 * ws-watch.mjs —— 被动等 NapCat 推消息（不发任何消息，只是等）
 *
 * 用法：node scripts/ws-watch.mjs 120
 * 然后你在 QQ 群里发一条消息（不用 @ 谁），看这里收不收得到。
 *
 * 关键：它会同时打印**所有** post_type，不只 message。
 * 如果连 notice 都没有，说明 NapCat 完全没在推（配置/登录/协议层的问题）。
 */

const URL = 'ws://127.0.0.1:3001'
const TOKEN = '<OneBot WS token>'
const SECONDS = Number(process.argv[2]) || 60

const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${TOKEN}` } })
const seen = new Map()
let total = 0

ws.addEventListener('open', () => {
  console.log(`✓ 连上 ${URL}`)
  console.log(`等 ${SECONDS} 秒。请在 QQ 群里发一条消息（不必 @ 谁）。\n`)
})

ws.addEventListener('message', (ev) => {
  total++
  let j = null
  try { j = JSON.parse(String(ev.data)) } catch { /* ignore */ }
  const t = j?.post_type ?? '(无)'
  seen.set(t, (seen.get(t) ?? 0) + 1)
  if (t === 'message') {
    console.log(`\n★ 消息事件 #${total}`)
    console.log('  type    :', j.message_type)
    console.log('  user_id :', j.user_id)
    console.log('  group_id:', j.group_id ?? '(私聊)')
    console.log('  message :', JSON.stringify(j.message).slice(0, 240))
  } else if (t !== 'meta_event') {
    console.log(`  [#${total}] ${t}  ${JSON.stringify(j).slice(0, 160)}`)
  }
})

ws.addEventListener('error', (e) => console.log('✗ 错误:', e?.error?.message ?? 'unknown'))
ws.addEventListener('close', (e) => console.log(`关闭 code=${e.code}`))

setTimeout(() => {
  console.log(`\n=== ${SECONDS} 秒内收到 ${total} 个事件 ===`)
  for (const [k, v] of seen) console.log(`  ${k}: ${v}`)
  const msgs = seen.get('message') ?? 0
  console.log(msgs
    ? '\n✓ NapCat 在推消息 —— 上报链路正常。'
    : '\n✗ 没收到任何消息事件 —— NapCat 侧没在推。')
  ws.close()
  setTimeout(() => process.exit(0), 300)
}, SECONDS * 1000)
