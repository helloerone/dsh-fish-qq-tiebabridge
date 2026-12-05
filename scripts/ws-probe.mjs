/**
 * ws-probe.mjs —— 直接当一个 OneBot 客户端连上 NapCat，看它到底推了什么
 *
 * 用法：node scripts/ws-probe.mjs [秒数]
 * 期间用 QQ 给<机器人昵称>发消息，这里会实时打印收到的事件。
 */

const URL = 'ws://127.0.0.1:3001'
const TOKEN = '<OneBot WS token>'
const SECONDS = Number(process.argv[2]) || 30

const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${TOKEN}` } })

let count = 0
const byType = new Map()

ws.addEventListener('open', () => {
  console.log(`✓ 已连上 ${URL}`)
  console.log(`监听 ${SECONDS} 秒——现在去 QQ 给<机器人昵称>发条消息（或在群里 @ 它）\n`)
})

ws.addEventListener('message', (ev) => {
  count++
  let j = null
  try { j = JSON.parse(String(ev.data)) } catch { /* 非 JSON */ }
  const type = j?.post_type ?? j?.meta_event_type ?? '(无 post_type)'
  byType.set(type, (byType.get(type) ?? 0) + 1)

  if (j?.post_type === 'message') {
    console.log(`\n★ 收到消息事件 #${count}`)
    console.log('  message_type :', j.message_type)
    console.log('  user_id      :', j.user_id)
    console.log('  group_id     :', j.group_id ?? '(私聊)')
    console.log('  self_id      :', j.self_id)
    console.log('  message      :', JSON.stringify(j.message).slice(0, 300))
    console.log('  sender       :', JSON.stringify(j.sender).slice(0, 200))
  } else {
    console.log(`  [${count}] ${type}`)
  }
})

ws.addEventListener('error', (e) => console.log('✗ 错误:', e?.error?.message ?? e?.message ?? 'unknown'))
ws.addEventListener('close', (e) => console.log(`关闭 code=${e.code} reason=${e.reason}`))

setTimeout(() => {
  console.log(`\n=== 收到 ${count} 个事件 ===`)
  for (const [k, v] of byType) console.log(`  ${k}: ${v}`)
  ws.close()
  setTimeout(() => process.exit(0), 300)
}, SECONDS * 1000)
