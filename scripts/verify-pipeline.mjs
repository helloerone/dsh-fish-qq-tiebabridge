/**
 * verify-pipeline.mjs —— 端到端验证「NapCat 消息 → 插件 → fish」
 *
 * 链路：NapCat WS → 插件 → POST fish /say → herReply → 发回 QQ
 *
 * 本脚本模拟一条 OneBot 群消息事件，喂给插件的 HTTP 上报入口，
 * 看插件会不会真的转给 fish 并拿回回复。
 *
 * ⚠ 注意：这会用真实配置（ownerQQ='10000'），所以这条消息会被记成
 *   「主人说的」，进她的事件流。测完就停，别反复跑。
 */

import { readFileSync } from 'node:fs'

const CFG = '<DSH 家目录>\\fish-qq-bridge-config.json'
const cfg = JSON.parse(readFileSync(CFG, 'utf8'))
const BASE = `http://127.0.0.1:${cfg.listenPort}/dsh-fish-qq`

console.log('=== 读插件状态 ===')
const st = await (await fetch(BASE + '/state')).json()
console.log('  OneBot:', JSON.stringify(st.onebot))
console.log('  fish  :', JSON.stringify(st.fish))
console.log('  stats :', JSON.stringify(st.stats))

console.log('\n=== 自检 ===')
const sc = await (await fetch(BASE + '/selfcheck')).json()
console.log(' ', sc.summary)
for (const c of sc.checks ?? []) console.log(`   ${c.ok ? '✓' : '✗'} ${c.label}: ${c.detail}`)

console.log('\n=== 模拟一条群消息（主人发的，带 owner:true）===')
const evt = {
  post_type: 'message',
  message_type: 'group',
  sub_type: 'normal',
  self_id: cfg.selfQQ,
  user_id: cfg.ownerQQ,
  group_id: cfg.groups.allow[0],
  message: [
    { type: 'at', data: { qq: cfg.selfQQ } },
    { type: 'text', data: { text: ' 在吗？' } },
  ],
  sender: { user_id: cfg.ownerQQ, nickname: '测试用户', card: '测试用户', role: 'owner' },
  time: Math.floor(Date.now() / 1000),
}

const t0 = Date.now()
const r = await fetch(BASE + '/onebot', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(evt),
})
const j = await r.json()
console.log(`  用时 ${Date.now() - t0}ms`)
console.log('  结果:', JSON.stringify(j, null, 2).slice(0, 1200))

console.log('\n=== 之后的统计 ===')
const st2 = await (await fetch(BASE + '/state')).json()
console.log(' ', JSON.stringify(st2.stats))
console.log('  最近:')
for (const x of (st2.recent ?? []).slice(0, 5)) {
  console.log(`    ${x.kind} ${x.why ?? ''} ${x.speaker ?? ''} ${x.chars ? x.chars + '字' : ''} ${x.ms ? x.ms + 'ms' : ''}`)
}
