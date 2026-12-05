import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'

const p = '<DSH 家目录>\\profiles\\desktop\\package.json'
const j = JSON.parse(readFileSync(p, 'utf8'))

const LINK = 'link:' + join(dirname(fileURLToPath(import.meta.url)), '..')

j.dependencies = j.dependencies || {}
j.dependencies['fish-qq-bridge'] = LINK

j.dsh = j.dsh || {}
j.dsh.profile = j.dsh.profile || {}
j.dsh.profile.bundles = j.dsh.profile.bundles || []
if (!j.dsh.profile.bundles.includes('fish-qq-bridge')) {
  j.dsh.profile.bundles.push('fish-qq-bridge')
}

writeFileSync(p, JSON.stringify(j, null, 2), 'utf8')

console.log('dependencies.fish-qq-bridge =', j.dependencies['fish-qq-bridge'])
console.log('bundles 含 fish-qq-bridge =', j.dsh.profile.bundles.includes('fish-qq-bridge'))
console.log('bundles 总数 =', j.dsh.profile.bundles.length)
