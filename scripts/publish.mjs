#!/usr/bin/env node
/**
 * publish.mjs —— 发包到 npm（手动版，走 npm stage）
 *
 * ## 为什么用 `npm stage publish` 而不是 `npm publish`
 *
 * npm 从 2026-08 起收紧了：
 *   - bypass-2FA 的 token 不能直接 `npm publish`（2027-01 全面禁）
 *   - 新账号不再发 TOTP 的 6 位码了
 *
 * `npm stage publish` 正是为这种情况设计的：*deferring proof-of-presence (2FA)
 * to a later point in time* —— **先把包递上去，2FA 验证延后**，
 * 而且验证可以在浏览器里点一下（Passkey / 验证器 / GitHub 登录），不用手输 6 位码。
 *
 * v0.7.0 就是这么发上去的（2026-12-06 实测）。
 *
 * ## 认证
 *
 * ⚠ **脚本不碰 token**。登录态从 npm 自己的配置读（`npm login --auth-type=web`）。
 * 没登录会明确报出来，并给出怎么登录。
 *
 * ## 用法
 *
 * ```bash
 * node scripts/publish.mjs            # 干跑：只检查，不真发
 * node scripts/publish.mjs --yes      # 真发（暂存 + 打印批准链接）
 * node scripts/publish.mjs --approve <stage-id>   # 批准暂存的版本
 * ```
 */

import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const args = process.argv.slice(2)
const DRY = !args.includes('--yes')
const approveIdx = args.indexOf('--approve')
const STAGE_ID = approveIdx >= 0 ? args[approveIdx + 1] : null
const tagIdx = args.indexOf('--tag')
const TAG = tagIdx >= 0 ? args[tagIdx + 1] : null

/** 找 npm：优先 PATH 上的真 npm，其次宿主自带的 pnpm。 */
function findNpm() {
  const candidates = [
    { cmd: 'npm', args: [], label: 'npm (PATH)' },
    { cmd: 'npm.cmd', args: [], label: 'npm.cmd (PATH)' },
  ]
  for (const c of candidates) {
    const r = spawnSync(c.cmd, ['--version'], { encoding: 'utf8', shell: true })
    if (r.status === 0) return { ...c, version: (r.stdout || '').trim() }
  }
  // 退回宿主自带的 pnpm（纯 JS，能用宿主 node 跑）
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const nodeExe = join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin', 'node.exe')
  const pnpmCjs = join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs')
  if (existsSync(nodeExe) && existsSync(pnpmCjs)) {
    return { cmd: nodeExe, args: [pnpmCjs], label: 'pnpm (宿主自带)', version: '?' }
  }
  return null
}

/** 跑一条 npm 命令，把输出透传。 */
function run(tool, cmdArgs) {
  const r = spawnSync(tool.cmd, [...tool.args, ...cmdArgs], {
    stdio: 'inherit',
    cwd: ROOT,
    shell: tool.cmd.endsWith('.cmd') || tool.cmd === 'npm',
  })
  return r.status ?? 1
}

console.log(`包名   ${pkg.name}@${pkg.version}`)
console.log(`仓库   ${pkg.repository?.url ?? '(没有)'}`)
console.log(`发布到 ${pkg.publishConfig?.registry || 'https://registry.npmjs.org/'}`)
if (TAG) console.log(`标签   ${TAG}`)
console.log('')

const tool = findNpm()
if (!tool) {
  console.error('✗ 找不到 npm。装一个 Node.js：https://nodejs.org/')
  process.exit(1)
}
console.log(`发布工具 ${tool.label}${tool.version !== '?' ? ` (v${tool.version})` : ''}`)
console.log('')

// ---- 1. 登录 ----
console.log('→ 检查登录状态…')
const who = spawnSync(tool.cmd, [...tool.args, 'whoami'], {
  encoding: 'utf8', cwd: ROOT, shell: tool.cmd.endsWith('.cmd') || tool.cmd === 'npm',
})
if (who.status !== 0) {
  console.error('')
  console.error('✗ 没登录 npm。用浏览器登录（不要手输密码）：')
  console.error('     npm login --auth-type=web --registry https://registry.npmjs.org/')
  console.error('')
  console.error('  （这个脚本不碰 token —— 那是你的凭据，你自己登录。）')
  process.exit(1)
}
console.log(`  已登录：${(who.stdout || '').trim()}`)

// ---- 2. npm 版本（stage 要 12+）----
const ver = spawnSync(tool.cmd, [...tool.args, '--version'], {
  encoding: 'utf8', cwd: ROOT, shell: tool.cmd.endsWith('.cmd') || tool.cmd === 'npm',
})
const verNum = parseInt((ver.stdout || '0').trim(), 10) || 0
if (verNum && verNum < 12) {
  console.error('')
  console.error(`✗ npm 版本太老（${verNum}）。`)
  console.error('  `npm stage publish`（绕开 6 位码的关键）要 npm 12+：')
  console.error('     npm install -g npm@12')
  process.exit(1)
}

// ---- 3. 批准暂存的版本 ----
if (STAGE_ID) {
  console.log('')
  console.log(`→ 批准暂存的版本 ${STAGE_ID}…`)
  console.log('  （它会打印一个 https://www.npmjs.com/auth/cli/... 链接 —— 点它，在浏览器里认证）')
  console.log('')
  const code = run(tool, ['stage', 'approve', STAGE_ID])
  if (code !== 0) {
    console.error('')
    console.error('✗ 批准失败。如果它要 6 位码而你没有：')
    console.error('   去看 npm stage list 的状态，或重新 stage publish 一次。')
    process.exit(code)
  }
  console.log('')
  console.log('✓ 批完了。核一下：npm view ' + pkg.name + ' version')
  process.exit(0)
}

// ---- 4. 打包自检 ----
console.log('')
console.log('→ 打包内容自检…')
const pack = spawnSync(tool.cmd, [...tool.args, 'pack', '--dry-run'], {
  encoding: 'utf8', cwd: ROOT, shell: tool.cmd.endsWith('.cmd') || tool.cmd === 'npm',
})
if (pack.status !== 0) {
  console.error('✗ 打包失败')
  process.exit(1)
}

// npm 的输出是 `npm notice 12.3kB README.md` 这种（大小和文件名同一行）。
// 只认「Tarball Contents」之后、「Tarball Details」之前的部分 —— 那才是文件清单。
// ⚠ npm 的 notice 输出走 **stderr**（stdout 只有 tarball 文件名那一句）。
//   早期版本走 stdout，npm 12 改了 —— 别只读 stdout。
const out = `${pack.stdout || ''}\n${pack.stderr || ''}`
const seg = out.split('Tarball Contents')[1]?.split('Tarball Details')[0] || ''
const files = seg.split(/\r?\n/)
  .map((l) => l.replace(/^npm notice\s*/, '').trim())
  .map((l) => l.replace(/^\S+\s+/, ''))          // 去掉前面的 "1.1kB" 大小
  .filter((l) => /\.(js|mjs|json|md|yml)$/.test(l))
const bad = files.filter((f) => /^(scripts|tests|docs)\//.test(f))
if (bad.length) {
  console.error('✗ 包里混进了不该进的文件：')
  for (const b of bad) console.error('   ' + b)
  process.exit(1)
}
if (!files.length) {
  console.error('✗ 解析不出文件清单（npm 的输出格式可能变了）—— 手动核一下：')
  console.error('   npm pack --dry-run')
  process.exit(1)
}
console.log(`  ${files.length} 个文件，都是该进的`)

// ---- 5. 干跑就到此为止 ----
if (DRY) {
  console.log('')
  console.log('✓ 检查通过。上面是干跑，没有真发。')
  console.log('  真发：node scripts/publish.mjs --yes')
  console.log('')
  console.log('  真发会走两步：')
  console.log('    1. npm stage publish --access public   （暂存，不需要 6 位码）')
  console.log('    2. npm stage approve <stage-id>        （会打印浏览器链接，点它认证）')
  process.exit(0)
}

// ---- 6. 暂存（真发）----
console.log('')
console.log('→ 暂存并发布…')
const stageArgs = ['stage', 'publish', '--access', 'public']
if (TAG) stageArgs.push('--tag', TAG)
const code = run(tool, stageArgs)
if (code !== 0) {
  console.error('')
  console.error('✗ 暂存失败。常见原因：')
  console.error('   - 版本号重复了（npm 不允许重发同一个版本）→ 改 package.json 的 version 再来')
  console.error('   - 名字被占了')
  console.error('   - npm 版本 < 12 → npm install -g npm@12')
  process.exit(code)
}

console.log('')
console.log('下一步：批准它。上面那行会有一个 stage id，比如 5b67055a-…')
console.log('  跑：node scripts/publish.mjs --approve <stage-id>')
console.log('  它会打印一个浏览器链接 —— 点它，在浏览器里用 Passkey/验证器认证。')
console.log('')
console.log('  核暂存状态：npm stage list')
