/**
 * run.mjs —— 一次跑全部测试
 *
 * 用法：node tests/run.mjs
 *   退出码 0 = 全过；1 = 有失败
 *
 * 为什么要一个总入口：单元测和冒烟测要分开看（一个测逻辑、一个测链路），
 * 但人要一个命令就知道「现在能不能用」。
 */

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const files = ['syntax.mjs', 'unit.mjs', 'media.test.mjs', 'extend.test.mjs', 'fishallow.test.mjs', 'buffer.test.mjs', 'outbound.test.mjs', 'voice.test.mjs', 'module.test.mjs', 'connect.test.mjs', 'ui.test.mjs', 'smoke.mjs']

let bad = 0
for (const f of files) {
  console.log(`\n${'#'.repeat(60)}\n# ${f}\n${'#'.repeat(60)}`)
  const r = spawnSync(process.execPath, [join(here, f)], { stdio: 'inherit' })
  if (r.status !== 0) bad++
}

console.log('\n' + '='.repeat(60))
if (bad) {
  console.log(`✗ ${bad} 个测试文件失败`)
  process.exit(1)
}
console.log('✓ 全部测试通过')
