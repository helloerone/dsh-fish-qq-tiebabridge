/**
 * group-history.mjs —— 看群里的最近消息，验证消息上报链路
 *
 * 用 OneBot 的 get_group_msg_history 拉最近的消息。
 * 能拉到 = NapCat 侧一切正常，消息能被读到。
 */

const URL = 'ws://127.0.0.1:3001'
const TOKEN = '<OneBot WS token>'
const GROUP = process.argv[2] || '1000000001'
const COUNT = Number(process.argv[3]) || 10

const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${TOKEN}` } })
const pending = new Map()
let seq = 0

function call (action, params = {}, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const echo = 'e' + (++seq)
    const timer = setTimeout(() => {
      pending.delete(echo)
      resolve({ timeout: true })
    }, timeoutMs)
    pending.set(echo, { resolve, clear: () => clearTimeout(timer) })
    ws.send(JSON.stringify({ action, params, echo }))
  })
}

ws.addEventListener('message', (ev) => {
  let j = null
  try { j = JSON.parse(String(ev.data)) } catch { /* ignore */ }
  if (j?.echo && pending.has(String(j.echo))) {
    const p = pending.get(String(j.echo))
    pending.delete(String(j.echo))
    p.clear()
    p.resolve(j)
  }
})

await new Promise((r) => ws.addEventListener('open', r))

const r = await call('get_group_msg_history', { group_id: Number(GROUP), count: COUNT, message_seq: 0 })
const msgs = r.data?.data?.messages ?? r.data?.messages ?? []

console.log(`群 ${GROUP} 最近 ${msgs.length} 条消息：\n`)
for (const m of msgs.slice(-COUNT)) {
  const who = m.sender?.card || m.sender?.nickname || m.sender?.user_id
  const text = Array.isArray(m.message)
    ? m.message.map((s) => s.data?.text ?? `[${s.type}]`).join('')
    : String(m.message ?? '')
  const t = new Date((m.time ?? 0) * 1000).toLocaleString('zh-CN')
  console.log(`  ${t}  ${String(who).padEnd(16)} ${String(text).slice(0, 90)}`)
}

if (!msgs.length) {
  console.log('  (没拉到消息)')
  console.log('  完整响应:', JSON.stringify(r.data ?? r).slice(0, 400))
}

ws.close()
setTimeout(() => process.exit(0), 300)
