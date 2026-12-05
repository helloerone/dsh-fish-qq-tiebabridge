// 从 NapCat 取好友和群列表，用于配白名单
import { createOneBotWs } from '../src/onebot/ws.js'
import { loadConfig } from '../src/core/config.js'

const { config: cfg } = loadConfig()
const ws = createOneBotWs({
  url: cfg.onebotWs,
  token: cfg.onebotWsToken,
  log: { info() {}, warn() {}, error() {} },
  onEvent: () => {},
})

await new Promise((r) => setTimeout(r, 2500))

if (!ws.isConnected()) {
  console.log('没连上 OneBot')
  process.exit(1)
}

const info = await ws.call('get_login_info', {}, 8000)
console.log('=== 机器人 ===')
console.log(`  ${info.data?.nickname} (${info.data?.user_id})`)

const groups = await ws.call('get_group_list', {}, 15000)
console.log('\n=== 群列表 ===')
if (groups.ok && Array.isArray(groups.data) && groups.data.length) {
  for (const g of groups.data) {
    console.log(`  ${g.group_id}  ${g.group_name}  (${g.member_count ?? '?'} 人)`)
  }
  console.log('\n把要接的群号填进 config.groups.allow')
} else {
  console.log('  没有群，或取不到：', groups.error || '(空)')
}

const friends = await ws.call('get_friend_list', {}, 15000)
console.log('\n=== 好友 ===')
if (friends.ok && Array.isArray(friends.data) && friends.data.length) {
  console.log(`  共 ${friends.data.length} 个`)
  for (const f of friends.data.slice(0, 15)) {
    console.log(`  ${f.user_id}  ${f.remark || f.nickname}`)
  }
  if (friends.data.length > 15) console.log(`  …还有 ${friends.data.length - 15} 个`)
} else {
  console.log('  没有好友，或取不到：', friends.error || '(空)')
}

ws.close()
setTimeout(() => process.exit(0), 300)
