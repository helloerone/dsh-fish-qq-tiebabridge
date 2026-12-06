#!/usr/bin/env node
/**
 * publish.mjs —— 一键发到 npm
 *
 * ## 为什么有这个脚本
 *
 * 本机**没有**独立 node/npm（只有 DSH 自带的 node 与 pnpm）。
 * 所以「发包」这件事对用户来说是四五个记不住的命令；
 * 这个脚本把它收成一条。
 *
 * ## 认证
 *
 * ⚠ **脚本不碰 token**。它只读 npm/pnpm 自己的配置（`~/.npmrc`），
 *   那是 pnpm 发布时的标准位置。token 从哪来、怎么写的，是用户的事。
 *
 *   没登录时会明确报「没登录」，并给出两条路：
 *     A. `pnpm login --registry https://registry.npmjs.org/`
 *     B. 把 token 写进 `~/.npmrc`：
 *        //registry.npmjs.org/:_authToken=npm_xxxxxxxx
 *
 * ## 用法
 *
 * ```bash
 * node scripts/publish.mjs            # 干跑：只检查，不真发
 * node scripts/publish.mjs --yes      # 真发
 * node scripts/publish.mjs --tag beta # 带标签
 * ```
 */

import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const args = process.argv.slice(2)
const DRY = !args.includes('--yes')
const tagIdx = args.indexOf('--tag')
const TAG = tagIdx >= 0 ? args[tagIdx + 1] : null

/** 找可用的 pnpm：优先宿主自带的，其次 PATH 上的。 */
function findPnpm() {
  const candidates = []
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  candidates.push(join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs'))
  candidates.push(join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'))
  for (const c of candidates) {
    if (existsSync(c)) return { cmd: process.execPath, args: [c], label: c }
  }
  // 退回 PATH 上的 pnpm / npm
  for (const name of ['pnpm', 'npm']) {
    const r = spawnSync(name, ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' })
    if (r.status === 0) return { cmd: name, args: [], label: `${name} (PATH)` }
  }
  return null
}

/** 跑一条命令并把输出透传。 */
function run(tool, cmdArgs, extraEnv) {
  const r = spawnSync(tool.cmd, [...tool.args, ...cmdArgs], {
    stdio: 'inherit',
    cwd: ROOT,
    env: { ...process.env, ...(extraEnv || {}) },
  })
  return r.status ?? 1
}

console.log(`包名   ${pkg.name}@${pkg.version}`)
console.log(`仓库   ${pkg.repository?.url ?? '(没有)'}`)
console.log(`发布到 ${pkg.publishConfig?.registry || 'https://registry.npmjs.org/'}`)
if (TAG) console.log(`标签   ${TAG}`)
console.log('')

const tool = findPnpm()
if (!tool) {
  console.error('✗ 找不到 pnpm 或 npm。')
  console.error('  宿主自带 pnpm：~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.cjs')
  console.error('  或者装一个独立的 Node.js（自带 npm）。')
  process.exit(1)
}
console.log(`发布工具 ${tool.label}`)
console.log('')

// ---- 1. 认证 ----
//
// ⚠ 三条路，按「token 要不要落盘」排：
//   A. `NPM_TOKEN` 环境变量 —— **推荐**：token 只活在这一条命令里，不落盘
//   B. `~/.npmrc`（或 profile 的 `.npmrc`）—— token 落盘，但只在这台机器上
//   C. `pnpm login` 交互式 —— 需要真 TTY，Electron-as-node 拿不到
//
// 环境变量名的坑：npm/pnpm 认的是 `npm_config_<key>` 形式，
// 而 key 里带 `/` 和 `:`（`//registry.npmjs.org/:_authToken`）——
// 在 PowerShell 里要用带花括号的写法才不会被解析错。
const tokenFromEnv = process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN || ''

const env = { ...process.env }
if (tokenFromEnv) {
  // npm 认这两个（顺序有讲究：先 _authToken，再 legacy 的 _auth）
  env['npm_config_//registry.npmjs.org/:_authToken'] = tokenFromEnv
  env.NODE_AUTH_TOKEN = tokenFromEnv
}

console.log('→ 检查登录状态…')
const who = spawnSync(tool.cmd, [...tool.args, 'whoami'], { encoding: 'utf8', cwd: ROOT, env })
if (who.status !== 0) {
  console.error('')
  console.error('✗ 没登录 npm。发布需要登录，三条路任选：')
  console.error('')
  console.error('  A. 环境变量（推荐，token 不落盘）—— 在插件目录里跑：')
  console.error('     $env:NPM_TOKEN = "npm_你的token"')
  console.error('     node scripts/publish.mjs --yes')
  console.error('')
  console.error('  B. 写进 ~/.npmrc（一行，只在这台机器上）：')
  console.error('     //registry.npmjs.org/:_authToken=npm_xxxxxxxx')
  console.error('')
  console.error('  C. 交互式登录（需要真 TTY，Electron-as-node 拿不到）：')
  console.error(`     ${pathOf(tool)} login --registry https://registry.npmjs.org/`)
  console.error('')
  console.error('  （这个脚本不碰 token —— 那是你的凭据，你自己给。）')
  process.exit(1)
}
console.log(`  已登录：${(who.stdout || '').trim()}`)

// ---- 2. 包名是否被占 ----
console.log('')
console.log('→ 检查包名是否可发布…')
const view = spawnSync(tool.cmd, [...tool.args, 'view', pkg.name, 'version'], { encoding: 'utf8', cwd: ROOT, env })
if (view.status === 0 && (view.stdout || '').trim()) {
  console.error(`✗ npm 上已经有 ${pkg.name}（当前版本 ${view.stdout.trim()}）。`)
  console.error('  同一个包名不能重复发布。要么改版本号，要么换包名。')
  process.exit(1)
}
console.log('  包名可用')

// ---- 3. 打包自检 ----
console.log('')
console.log('→ 打包内容自检…')
const pack = spawnSync(tool.cmd, [...tool.args, 'pack', '--dry-run'], { encoding: 'utf8', cwd: ROOT, env })
if (pack.status !== 0) {
  console.error('✗ 打包失败')
  process.exit(1)
}
const files = (pack.stdout || '').split(/\r?\n/).filter((l) => /^\S+\.(js|mjs|json|md|yml)$/.test(l.trim()))
const bad = files.filter((f) => /^(scripts|tests|docs)\//.test(f.trim()))
if (bad.length) {
  console.error('✗ 包里混进了不该进的文件：')
  for (const b of bad) console.error('   ' + b.trim())
  process.exit(1)
}
console.log(`  ${files.length} 个文件，都是该进的`)

// ---- 4. 发 ----
if (DRY) {
  console.log('')
  console.log('✓ 检查通过。上面是干跑，没有真发。')
  console.log('  真发：node scripts/publish.mjs --yes')
  process.exit(0)
}

console.log('')
console.log('→ 发布…')
const pubArgs = ['publish', '--access', 'public']
if (TAG) pubArgs.push('--tag', TAG)
const code = run(tool, pubArgs, env)
if (code !== 0) {
  console.error('')
  console.error('✗ 发布失败。常见原因：')
  console.error('   - 版本号重复了（npm 不允许重发同一个版本）→ 改 package.json 的 version 再来')
  console.error('   - token 权限不够（要 Read and write）')
  console.error('   - 包名被占了')
  process.exit(code)
}

console.log('')
console.log('✓ 发上去了。')
console.log(`  ${pkg.name}@${pkg.version}`)
console.log(`  npm 页面：https://www.npmjs.com/package/${pkg.name}`)
console.log('')
console.log('下一步：')
console.log('  1. 去 https://www.npmjs.com/settings/access-tokens 确认 token 有 Read and write')
console.log('  2. 等 npm 索引刷新（通常几分钟，最久半小时）')
console.log('  3. 在 DSH 市场里搜 "dsh-fish" 应该能搜到这个插件')
console.log('  4. 给作者开一个 Issue，请他在 README 里挂我们的链接：')
console.log('     https://github.com/mochi-fish/dsh-fish/issues')
console.log('     （作者在 docs/插件约定.md §7 写了流程：给仓库地址 + 一句话说明）')

function pathOf(tool) {
  if (tool.args.length) return `${process.execPath} ${tool.args[0]}`
  return tool.cmd
}
