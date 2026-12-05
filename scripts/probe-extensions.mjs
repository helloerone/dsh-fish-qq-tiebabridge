/**
 * probe-extensions.mjs —— 实测能力扩展
 *
 * 1. 探测宿主有没有 generate_image
 * 2. 看 fish 当前放行了什么
 * 3. 给出建议（不自动写，除非 --apply）
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { probeAll, planAllow } from '../src/core/extend.js'

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const FISH_CONFIG = join(DSH_HOME, '..', '.dsh-fish', 'config.json')

console.log('=== 探测扩展 ===')
const list = probeAll()
for (const e of list) {
  console.log(`\n${e.label}  (${e.tools.length} 个工具)`)
  console.log(`  来源 : ${e.plugin}`)
  console.log(`  装了 : ${e.installed ? '✓' : '✗'}  ${e.note}`)
  console.log(`  工具 : ${e.tools.join(', ')}`)
  console.log(`  作用 : ${e.why}`)
}

console.log('\n=== fish 当前 tools.allow ===')
let fishCfg = null
try {
  fishCfg = JSON.parse(readFileSync(FISH_CONFIG, 'utf8'))
  const allow = fishCfg?.tools?.allow ?? []
  console.log(allow.length ? allow.join(', ') : '(空 —— 只有她自己的 19 件)')
} catch (e) {
  console.log('读不到 fish 配置：', e?.message ?? e)
}

console.log('\n=== 建议 ===')
const installedTools = list.filter((e) => e.installed).flatMap((e) => e.tools)
const cur = fishCfg?.tools?.allow ?? []
const plan = planAllow(cur, installedTools)
if (!plan.added.length) {
  console.log('  没有可加的（都已放行，或来源插件都没装）')
} else {
  console.log(`  可以加 ${plan.added.length} 个工具进 fish config.tools.allow：`)
  for (const t of plan.added) console.log(`    "${t}"`)
  console.log('\n  加完之后重启 DSH，她就能用了。')
}

if (process.argv.includes('--apply')) {
  console.log('\n=== 正在写入 ===')
  fishCfg.tools = fishCfg.tools ?? {}
  fishCfg.tools.allow = plan.next
  const { writeFileSync } = await import('node:fs')
  writeFileSync(FISH_CONFIG, JSON.stringify(fishCfg, null, 2), 'utf8')
  console.log('已写入:', plan.next.join(', '))
} else {
  console.log('\n（要真的写进去，加 --apply）')
}
