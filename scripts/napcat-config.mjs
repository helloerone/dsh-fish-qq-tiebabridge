/**
 * napcat-config.mjs —— 把 NapCat 的全部配置读出来，找和「消息上报」有关的开关
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const DIR = '<NAPCAT 目录>\\napcat\\config'

function walk (dir, depth = 0) {
  const out = []
  let items = []
  try { items = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const it of items) {
    const p = join(dir, it.name)
    if (it.isDirectory()) { out.push(...walk(p, depth + 1)); continue }
    if (it.name.endsWith('.json')) out.push(p)
  }
  return out
}

const files = walk(DIR)
console.log('=== 配置文件清单 ===')
for (const f of files) console.log('  ' + f.replace(DIR + '\\', ''))

console.log('\n=== 含「上报 / push / message / event」的配置项 ===')
const KEY = /push|report|message|event|enable/i
for (const f of files) {
  let j = null
  try { j = JSON.parse(readFileSync(f, 'utf8')) } catch { continue }
  const hits = []
  function scan (o, path) {
    if (!o || typeof o !== 'object') return
    for (const [k, v] of Object.entries(o)) {
      const p = path ? path + '.' + k : k
      if (typeof v === 'object' && v !== null) { scan(v, p); continue }
      if (KEY.test(k) && typeof v !== 'string') hits.push(`${p} = ${JSON.stringify(v)}`)
      else if (KEY.test(k) && typeof v === 'string' && v.length < 60) hits.push(`${p} = ${JSON.stringify(v)}`)
    }
  }
  scan(j, '')
  if (!hits.length) continue
  console.log('\n--- ' + f.replace(DIR + '\\', '') + ' ---')
  for (const h of hits.slice(0, 40)) console.log('  ' + h)
}
