/**
 * napcat-query.mjs —— 通过 OneBot WS 查 NapCat 的运行状态
 *
 * 回答的问题：
 *   - <机器人昵称>登录成功了吗
 *   - 它在哪些群里
 *   - 群消息上报开着吗
 */

const URL = 'ws://127.0.0.1:3001'
const TOKEN = '<OneBot WS token>'

const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${TOKEN}` } })
const pending = new Map()
let seq = 0

function call (action, params = {}, timeoutMs = 8000) {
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
console.log('✓ 已连上 NapCat OneBot WS\n')

const login = await call('get_login_info')
console.log('=== 登录信息 ===')
console.log(' ', JSON.stringify(login.data || login).slice(0, 300))

const status = await call('get_status')
console.log('\n=== 运行状态 ===')
console.log(' ', JSON.stringify(status.data || status).slice(0, 400))

const friends = await call('get_friend_list')
console.log('\n=== 好友 ===')
if (friends.data?.data) {
  console.log('  共', friends.data.data.length, '个')
  for (const f of friends.data.data.slice(0, 8)) console.log('   ', f.user_id, f.remark || f.nickname)
} else {
  console.log(' ', JSON.stringify(friends.data || friends).slice(0, 200))
}

const groups = await call('get_group_list')
console.log('\n=== 群列表 ===')
if (groups.data?.data) {
  console.log('  共', groups.data.data.length, '个')
  for (const g of groups.data.data) console.log('   ', g.group_id, g.group_name, `(${g.member_count ?? '?'} 人)`)
} else {
  console.log(' ', JSON.stringify(groups.data || groups).slice(0, 200))
}

ws.close()
setTimeout(() => process.exit(0), 300)
