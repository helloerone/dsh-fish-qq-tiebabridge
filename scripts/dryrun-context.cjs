/**
 * 演练脚本：模拟群消息，验证「关键词唤醒 + 上文拼接」
 * ⚠ 必须在 dryRun 开着时跑 —— 一条都不真发到 QQ。
 *
 * 用法：node scripts/dryrun-context.cjs
 */
const BASE = 'http://127.0.0.1:51355/dsh-fish-qq/onebot'

async function postMsg(userId, nickname, text, at) {
  const segs = []
  if (at) segs.push({ type: 'at', data: { qq: '3605045825', name: '鱼' } })
  segs.push({ type: 'text', data: { text } })
  const ev = {
    post_type: 'message',
    message_type: 'group',
    self_id: 3605045825,
    user_id: userId,
    group_id: 124541130,
    message: segs,
    sender: { user_id: userId, nickname, card: '', role: 'member' },
    time: Math.floor(Date.now() / 1000),
  }
  const r = await fetch(BASE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ev),
  })
  return { status: r.status, json: await r.json().catch(() => null) }
}

async function main() {
  console.log('=== 演练：关键词唤醒 + 上文（dryRun，不真发）===\n')

  console.log('① 路人甲：「这个链接打不开，有人遇到过吗」（不唤醒）')
  console.log('   ', JSON.stringify(await postMsg(11111, '路人甲', '这个链接打不开，有人遇到过吗', false)))

  console.log('\n② 路人乙：「我也是，打不开」（不唤醒）')
  console.log('   ', JSON.stringify(await postMsg(22222, '路人乙', '我也是，打不开', false)))

  console.log('\n③ 路人丙：「鱼，你们说的链接是哪个」（命中唤醒词「鱼」）')
  console.log('   ', JSON.stringify(await postMsg(33333, '路人丙', '鱼，你们说的链接是哪个', false)))

  console.log('\n④ 主人自己：「我查到了，是 DNS 的问题」（不唤醒）')
  console.log('   ', JSON.stringify(await postMsg(983423807, '主人', '我查到了，是 DNS 的问题', false)))

  console.log('\n⑤ 主人自己：「鱼，那个链接的解决办法是啥」（命中唤醒词，且是主人）')
  console.log('   ', JSON.stringify(await postMsg(983423807, '主人', '鱼，那个链接的解决办法是啥', false)))

  console.log('\n=== 插件状态 ===')
  const st = await fetch('http://127.0.0.1:51355/dsh-fish-qq/state').then((r) => r.json())
  console.log('  forwarded =', st.stats.forwarded, ' skipped =', st.stats.skipped)
  console.log('  buffers   =', JSON.stringify(st.buffers ?? null))
  console.log('\n=== 最近几条（看递给她的是什么）===')
  for (const n of (st.recent ?? []).slice(0, 6)) {
    console.log('  ', JSON.stringify(n))
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
