/**
 * ws-conn-count.mjs —— NapCat 能同时接几个 WS 客户端？
 *
 * 背景：NapCat 配了一个 websocketServer(:3001，我的插件连它)
 *      和一个 websocketClient(-> 6199，那个没人听)
 * 如果 NapCat 对「同时建立的连接数」有限制，我这个第二个客户端可能连上了
 * 但收不到推送。
 *
 * 测法：并发连 N 个 WS，看各自能不能收到心跳/事件。
 */

const URL = 'ws://127.0.0.1:3001'
const TOKEN = '<OneBot WS token>'
const N = Number(process.argv[2]) || 3

const socks = []
for (let i = 0; i < N; i++) {
  const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${TOKEN}` } })
  const rec = { i, ws, opened: false, events: 0, messages: 0, err: '' }
  ws.addEventListener('open', () => { rec.opened = true })
  ws.addEventListener('message', (ev) => {
    rec.events++
    let j = null
    try { j = JSON.parse(String(ev.data)) } catch { /* ignore */ }
    if (j?.post_type === 'message') {
      rec.messages++
      console.log(`  [连接${i}] ★ 收到消息事件: ${j.message_type} from ${j.user_id}`)
    }
  })
  ws.addEventListener('error', (e) => { rec.err = String(e?.error?.message ?? e?.message ?? 'err') })
  ws.addEventListener('close', (e) => { rec.err = `closed ${e.code}` })
  socks.push(rec)
}

await new Promise((r) => setTimeout(r, 8000))

console.log('=== 并发连接结果 ===')
for (const r of socks) {
  console.log(`  连接${r.i}: ${r.opened ? '已连上' : '没连上'}  事件=${r.events}  消息=${r.messages}  ${r.err || ''}`)
}
console.log(`\n（现有插件也占着一个连接；这里同时连 ${N} 个）`)

for (const r of socks) { try { r.ws.close() } catch { /* ignore */ } }
setTimeout(() => process.exit(0), 300)
