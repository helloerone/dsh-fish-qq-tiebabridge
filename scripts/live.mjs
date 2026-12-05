/**
 * live.mjs —— 真机联调脚本
 *
 * 在真实环境里跑一遍：真 NapCat + 真 fish。
 * 不装进 DSH，单独起一份看看能不能通。
 *
 * 用法：
 *   node scripts/live.mjs                    # 只做连接检查
 *   node scripts/live.mjs --say "测试一句"    # 真的给她发一句
 */

import { loadConfig } from '../src/core/config.js'
import { fishWhoami } from '../src/fish/say.js'
import { createOneBotWs } from '../src/onebot/ws.js'

const args = process.argv.slice(2)
const sayIdx = args.indexOf('--say')
const testText = sayIdx >= 0 ? args[sayIdx + 1] : ''

const { config: cfg } = loadConfig()

console.log('=== 配置 ===')
console.log('  模式      :', cfg.onebotMode)
console.log('  OneBot WS :', cfg.onebotWs)
console.log('  fish      :', `${cfg.fishHost}:${cfg.fishPort}`)
console.log('  ownerQQ   :', cfg.ownerQQ ? cfg.ownerQQ.slice(0, 2) + '****' : '(未填)')
console.log('  selfQQ    :', cfg.selfQQ ? cfg.selfQQ.slice(0, 2) + '****' : '(未填)')
console.log('  群白名单  :', cfg.groups.allow.length ? cfg.groups.allow.join(', ') : '(空)')

console.log('\n=== fish 桥口 ===')
const who = await fishWhoami({ host: cfg.fishHost, port: cfg.fishPort, timeoutMs: 5000 })
console.log(who.ok ? `  ✓ ${who.detail}` : `  ✗ ${who.detail}`)

console.log('\n=== OneBot WS ===')
const ws = createOneBotWs({
  url: cfg.onebotWs,
  token: cfg.onebotWsToken,
  log: { info: (m) => console.log('  [ws]', m), warn: (m) => console.log('  [ws warn]', m), error: (m) => console.log('  [ws err]', m) },
  onEvent: (ev) => {
    if (ev.post_type === 'message') {
      console.log(`  [event] ${ev.message_type} from ${ev.user_id}: ${JSON.stringify(ev.message).slice(0, 100)}`)
    }
  },
})

await new Promise((r) => setTimeout(r, 3000))
console.log(ws.isConnected() ? '  ✓ 连上了' : '  ✗ 没连上')

if (ws.isConnected()) {
  console.log('\n=== get_login_info ===')
  const info = await ws.call('get_login_info', {}, 8000)
  console.log(info.ok ? `  ✓ ${info.data?.nickname}(${info.data?.user_id})` : `  ✗ ${info.error}`)

  console.log('\n=== 好友 / 群列表 ===')
  const friends = await ws.call('get_friend_list', {}, 10000)
  if (friends.ok && Array.isArray(friends.data)) {
    console.log(`  好友 ${friends.data.length} 个`)
    for (const f of friends.data.slice(0, 5)) console.log(`    - ${f.nickname}(${f.user_id})`)
  } else {
    console.log('  好友列表:', friends.error || '(空)')
  }
  const groups = await ws.call('get_group_list', {}, 10000)
  if (groups.ok && Array.isArray(groups.data)) {
    console.log(`  群 ${groups.data.length} 个`)
    for (const g of groups.data.slice(0, 10)) console.log(`    - ${g.group_name}(${g.group_id})`)
  } else {
    console.log('  群列表:', groups.error || '(空)')
  }
}

if (testText) {
  console.log('\n=== 真发一句给 fish ===')
  const { sayToFish } = await import('../src/fish/say.js')
  const r = await sayToFish({
    text: testText,
    scene: 'private',
    channel: 'qq-private:' + cfg.ownerQQ,
    speaker: '测试',
    speakerId: cfg.ownerQQ,
  }, { host: cfg.fishHost, port: cfg.fishPort, timeoutMs: 120000, log: console })
  console.log(r.ok ? `  ✓ 她回了：${r.reply}` : `  ✗ ${r.error}`)
}

ws.close()
setTimeout(() => process.exit(0), 500)
