// 用 GitHub API 推 commit（git 的 HTTPS 栈连不上，但 gh api 能通）
// 用法：node .push-via-api.mjs <文件路径> [commit message]
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = 'helloerone/dsh-fish-qq-tiebabridge'
const BRANCH = 'main'
const LOCAL = 'C:/Users/98342/Documents/deepseek-harness/default-workspace/fish-qq-bridge'

// 用法：node .push-via-api.mjs <文件路径...> -- <commit message>
//（`--` 之后全是说明文字，不会被当成文件路径）
const sep = process.argv.indexOf('--')
const fileArgs = sep >= 0 ? process.argv.slice(2, sep) : process.argv.slice(2)
const files = fileArgs.filter((a) => !a.startsWith('-'))
if (!files.length) {
  console.error('用法：node .push-via-api.mjs <文件路径...> -- <说明>')
  process.exit(1)
}
const message = sep >= 0 ? process.argv.slice(sep + 1).join(' ') : 'update'

const tmp = mkdtempSync(join(tmpdir(), 'ghapi-'))

function ghJson(args, body) {
  const argsOut = [...args]
  if (body !== undefined) {
    const f = join(tmp, `body-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
    writeFileSync(f, JSON.stringify(body), 'utf8')
    argsOut.push('--input', f)
  }
  const r = spawnSync('gh', argsOut, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 })
  if (r.status !== 0) {
    console.error('gh 失败:', (r.stderr || r.stdout || '').trim())
    process.exit(1)
  }
  return JSON.parse(r.stdout)
}

// 1. 当前远端 ref
const ref = ghJson(['api', `repos/${REPO}/git/ref/heads/${BRANCH}`])
const baseSha = ref.object.sha
console.log('远端当前:', baseSha)

// 2. 每个文件建 blob
const treeEntries = []
for (const rel of files) {
  const content = readFileSync(join(LOCAL, rel), 'utf8')
  const blob = ghJson(['api', '--method', 'POST', `repos/${REPO}/git/blobs`], { content, encoding: 'utf-8' })
  console.log(`blob ${rel}: ${blob.sha}`)
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha })
}

// 3. 新 tree
const tree = ghJson(['api', '--method', 'POST', `repos/${REPO}/git/trees`], {
  base_tree: baseSha,
  tree: treeEntries,
})
console.log('新 tree:', tree.sha)

// 4. 新 commit
const commit = ghJson(['api', '--method', 'POST', `repos/${REPO}/git/commits`], {
  message,
  tree: tree.sha,
  parents: [baseSha],
})
console.log('新 commit:', commit.sha)

// 5. 更新 ref
const updated = ghJson(['api', '--method', 'PATCH', `repos/${REPO}/git/refs/heads/${BRANCH}`], {
  sha: commit.sha,
  force: false,
})
console.log('已更新 ref →', updated.object.sha)
console.log('✅ 推送完成:', `https://github.com/${REPO}/commit/${commit.sha}`)

// 6. 把本地 ref 也指过去（内容一致，历史对齐，下次 push 不会分叉）
const localSha = spawnSync('git', ['-C', LOCAL, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()
const localTree = spawnSync('git', ['-C', LOCAL, 'rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).stdout.trim()
console.log(`本地 HEAD: ${localSha}（树 ${localTree}）`)
console.log(`远端新树: ${tree.sha}`)
console.log(localTree === tree.sha
  ? '✅ 两边树一致 —— 只需把本地 ref 指过去'
  : '⚠ 树不同（本地还有别的改动？）')
