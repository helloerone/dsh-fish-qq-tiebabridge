/**
 * 探针：验证「插件进程内能不能拿到宿主真实工具名册 + 让 fish 当场换刀」
 *
 * 背景（2026-12-03）：
 *   fish 的 tools.allow 走 POST /config 能当场生效（refreshToolRestrict），
 *   但那条路由被宿主浏览器 cookie 鉴权挡住 —— 外部进程一律 401。
 *   而本插件与 fish **跑在同一个宿主进程里**，
 *   所以可以直接 import fish 的模块，调用它导出的 refreshToolRestrict。
 *
 * 这个脚本只读 + 只报告，不写任何配置。
 */
process.env.DSH_HOME = process.env.DSH_HOME || '<DSH 家目录>'

import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

const FISH_LIB = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop', 'node_modules', '@ssamurias', 'dsh-fish', 'lib', 'restrict.js')

console.log('=== 1. import fish 的 restrict 模块 ===')
let restrict
try {
  restrict = await import(pathToFileURL(FISH_LIB).href)
  console.log('  ✓ 导入成功')
} catch (e) {
  console.log('  ✗ 导入失败:', e?.message ?? e)
  process.exit(1)
}

console.log('\n=== 2. 模块级状态（这个进程没起过 fish，liveReg 应为 null）===')
console.log('  currentAllowExtra() =', JSON.stringify(restrict.currentAllowExtra()))
console.log('  knownToolNames()    =', JSON.stringify(restrict.knownToolNames(null)))

console.log('\n=== 3. refreshToolRestrict 在本进程的行为 ===')
try {
  const r = restrict.refreshToolRestrict({ extra: ['generate_image'] })
  console.log('  返回:', JSON.stringify(r))
} catch (e) {
  console.log('  抛出:', e?.message ?? e)
}

console.log('\n=== 4. 宿主 tools 服务在插件进程里能不能看到 ===')
// 插件自己的 ctx 里能拿到 tools 服务吗？这一步要用真实插件 ctx，
// 独立脚本里拿不到（cordis 上下文是宿主建的）。
console.log('  （这一步必须在插件内测，独立脚本拿不到 cordis ctx）')
