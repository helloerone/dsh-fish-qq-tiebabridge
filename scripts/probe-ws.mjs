// 测试能否连上 NapCat 的 OneBot WebSocket
const url = 'ws://127.0.0.1:3001'
const token = '<OneBot WS token>'

const ws = new WebSocket(url, {
  headers: { Authorization: `Bearer ${token}` },
})

const timer = setTimeout(() => {
  console.log('超时：15 秒内没收到任何事件')
  try { ws.close() } catch {}
  process.exit(1)
}, 15000)

let events = 0
ws.addEventListener('open', () => {
  console.log('✓ 连上了', url)
})
ws.addEventListener('message', (ev) => {
  events++
  const raw = String(ev.data)
  let j = null
  try { j = JSON.parse(raw) } catch {}
  if (events <= 5) {
    console.log(`[${events}] post_type=${j?.post_type ?? '?'} message_type=${j?.message_type ?? '?'} ${raw.slice(0, 150)}`)
  }
})
ws.addEventListener('error', (e) => {
  console.log('✗ 错误:', e?.message ?? e?.error?.message ?? 'unknown')
})
ws.addEventListener('close', (e) => {
  console.log('关闭:', e.code, e.reason)
})

// 10 秒后手动发个 API 请求看看
setTimeout(() => {
  console.log('\n--- 发 get_login_info ---')
  ws.send(JSON.stringify({ action: 'get_login_info', params: {}, echo: 'test-1' }))
}, 2000)

setTimeout(() => {
  clearTimeout(timer)
  console.log(`\n共收到 ${events} 个事件`)
  try { ws.close() } catch {}
  process.exit(0)
}, 10000)
