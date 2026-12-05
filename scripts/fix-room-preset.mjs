/**
 * fix-room-preset.mjs —— 让已存在的群房用上正确的预设
 *
 * ## 问题
 *
 * fish 建群房会话时用的是 `config.tools.preset`；那为空 → 跟随宿主默认
 * → 宿主默认是 dsh-ops 的 `ops-ptc` → 那条会话里模型只有 `run_code` 一个工具
 * → 她开始写代码而不是说话，而 `run_code` 又被 fish 的白名单挡住
 * → 就是最初「她什么都做不了」的那个死循环。
 *
 * 已建的群房会话（channels.json 里记着 sessionId）会被**复用**，
 * 所以改配置不会自动生效——得让它重建。
 *
 * ## 做法
 *
 * 删掉 channels.json 里对应群的那条记录（fish 会重建 rooms）。
 * 事件流不动（那条会话的历史还在，只是不再被复用）。
 */

import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

const FISH_ROOT = '<fish 数据目录>'
const CHANNELS = join(FISH_ROOT, 'channels.json')
const CONFIG = join(FISH_ROOT, 'config.json')

// 1. 确认预设已固定
const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'))
console.log('=== fish 配置 ===')
console.log('  tools.preset =', JSON.stringify(cfg.tools?.preset))
if (cfg.tools?.preset !== 'standard') {
  console.log('  ⚠ 不是 standard，先改')
  cfg.tools = cfg.tools ?? {}
  cfg.tools.preset = 'standard'
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), 'utf8')
  console.log('  ✓ 已改成 standard')
}

// 2. 列出现在的群房
if (!existsSync(CHANNELS)) {
  console.log('\n还没有 channels.json（没建过群房）——不用处理')
  process.exit(0)
}
const ch = JSON.parse(readFileSync(CHANNELS, 'utf8'))
console.log('\n=== 现在的群房 ===')
for (const e of ch.list ?? []) console.log(`  ${e.key} -> ${e.sessionId}`)

// 3. 删掉所有群房记录（让它们按新预设重建）
const keep = (ch.list ?? []).filter((e) => !String(e.key).startsWith('qq-group:'))
const removed = (ch.list ?? []).length - keep.length

if (removed > 0) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  copyFileSync(CHANNELS, `${CHANNELS}.bak-${stamp}`)
  ch.list = keep
  writeFileSync(CHANNELS, JSON.stringify(ch, null, 2), 'utf8')
  console.log(`\n✓ 移除了 ${removed} 条群房记录（下一条群消息会用新预设重建）`)
  console.log('  备份:', `${CHANNELS}.bak-${stamp}`)
} else {
  console.log('\n没有要移除的群房记录')
}

console.log('\n=== 下一步 ===')
console.log('  1. 重启 DSH（让 tools.preset 生效）')
console.log('  2. 在群里 @ <机器人昵称> 说一句话 → 它会用 standard 预设建一间新房')
console.log('  3. 之后可以在 fish 设置页看「群聊」那间房的工具数（应该是 20+，不是 1）')
