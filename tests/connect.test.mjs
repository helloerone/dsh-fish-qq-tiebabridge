/**
 * connect.test.mjs —— 「一键连接」与兼容层的单测
 *
 * 重点：
 *   - 吧名 URL 编码要解回真名（上游没修时靠我们兜底）
 *   - 检测到别人的 QQ 桥要**让路**（不抢消息通道）
 *   - 一键连接只改自己的东西（放行工具名），别的不碰
 *   - 检查清单的形状统一，UI 才不用为每种情况写一套
 */

import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  decodeBarName, normalizeBarNames, normalizeMcpResult,
} from '../src/modules/tieba-materials.js'
import {
  findInstalledPackage, detectMessageChannelOwner, inspectConnections,
  OFFICIAL_BRIDGE_PKG, COMMUNITY_BRIDGE_PKG,
} from '../src/modules/connect.js'
import { TOOL_NAME } from '../src/modules/tieba-tool.js'

let passed = 0, failed = 0
const fails = []

async function t(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    fails.push({ name, err })
    console.log(`  ✗ ${name}`)
    console.log(`      ${err?.message ?? err}`)
  }
}

console.log('\n=== 吧名解码（上游没修时的兜底）===')

await t('URL 编码的吧名解回真名', () => {
  assert.equal(decodeBarName('%E5%AD%99%E7%AC%91%E5%B7%9D'), '孙笑川')
})

await t('已经解码过的原样返回', () => {
  assert.equal(decodeBarName('孙笑川'), '孙笑川')
})

await t('英文吧名不受影响', () => {
  assert.equal(decodeBarName('deepseek'), 'deepseek')
})

await t('空值不炸', () => {
  assert.equal(decodeBarName(''), '')
  assert.equal(decodeBarName(null), '')
  assert.equal(decodeBarName(undefined), '')
})

await t('编码坏了要保留原样（不能让一个坏字段毁掉整条）', () => {
  assert.equal(decodeBarName('%zz'), '%zz')
})

await t('normalizeBarNames 改 kw / fname 两个字段', () => {
  const th = { kw: '%E5%AD%99%E7%AC%91%E5%B7%9D', fname: '%E5%AD%99%E7%AC%91%E5%B7%9D' }
  normalizeBarNames(th)
  assert.equal(th.kw, '孙笑川')
  assert.equal(th.fname, '孙笑川')
})

await t('normalizeMcpResult 处理列表里的每一条', () => {
  const r = { threads: [{ id: 1, kw: '%E5%AD%99%E7%AC%91%E5%B7%9D' }, { id: 2, kw: 'deepseek' }] }
  normalizeMcpResult(r, 'tieba_list')
  assert.equal(r.threads[0].kw, '孙笑川')
  assert.equal(r.threads[1].kw, 'deepseek')
})

await t('normalizeMcpResult 处理单帖的顶层字段', () => {
  const r = { tid: '1', kw: '%E5%AD%99%E7%AC%91%E5%B7%9D' }
  normalizeMcpResult(r, 'tieba_thread')
  assert.equal(r.kw, '孙笑川')
})

await t('normalizeMcpResult 不碰非对象', () => {
  assert.equal(normalizeMcpResult('文本', 'tieba_list'), '文本')
  assert.equal(normalizeMcpResult(null, 'tieba_list'), null)
})

console.log('\n=== 让路：检测到别人的 QQ 桥 ===')

function makeProfile(pkgs = []) {
  const dir = mkdtempSync(join(tmpdir(), 'fqb-profile-'))
  for (const p of pkgs) {
    const d = join(dir, 'node_modules', ...p.split('/'))
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({ name: p, version: '1.0.0' }))
  }
  return dir
}

await t('没装任何桥 → 通道归我们自己', () => {
  const dir = makeProfile([])
  try {
    const r = detectMessageChannelOwner(dir)
    assert.equal(r.owner, 'none')
    assert.ok(r.note.includes('我们自己'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('装了官方桥 → 让路', () => {
  const dir = makeProfile([OFFICIAL_BRIDGE_PKG])
  try {
    const r = detectMessageChannelOwner(dir)
    assert.equal(r.owner, OFFICIAL_BRIDGE_PKG)
    assert.ok(r.note.includes('让它管'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('装了社区桥 → 也让路', () => {
  const dir = makeProfile([COMMUNITY_BRIDGE_PKG])
  try {
    const r = detectMessageChannelOwner(dir)
    assert.equal(r.owner, COMMUNITY_BRIDGE_PKG)
    assert.ok(r.note.includes('让它管'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('官方桥优先于社区桥', () => {
  const dir = makeProfile([OFFICIAL_BRIDGE_PKG, COMMUNITY_BRIDGE_PKG])
  try {
    const r = detectMessageChannelOwner(dir)
    assert.equal(r.owner, OFFICIAL_BRIDGE_PKG)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('findInstalledPackage 认得 scoped 包', () => {
  const dir = makeProfile([OFFICIAL_BRIDGE_PKG])
  try {
    const r = findInstalledPackage(OFFICIAL_BRIDGE_PKG, dir)
    assert.equal(r.installed, true)
    assert.ok(r.path.includes('fish-bridge'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('没装时 installed=false（不是抛错）', () => {
  const dir = makeProfile([])
  try {
    const r = findInstalledPackage(OFFICIAL_BRIDGE_PKG, dir)
    assert.equal(r.installed, false)
    assert.equal(r.path, '')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('profileDir 为空也不炸', () => {
  const r = findInstalledPackage(OFFICIAL_BRIDGE_PKG, '')
  assert.equal(r.installed, false)
})

console.log('\n=== 检查清单的形状（UI 靠它统一渲染）===')

await t('每一步都有 id/label/ok/detail/fix', async () => {
  const dir = makeProfile([])
  try {
    const r = await inspectConnections({ profileDir: dir })
    assert.ok(Array.isArray(r.steps) && r.steps.length > 0)
    for (const s of r.steps) {
      assert.equal(typeof s.id, 'string')
      assert.equal(typeof s.label, 'string')
      assert.equal(typeof s.ok, 'boolean')
      assert.equal(typeof s.detail, 'string')
      assert.equal(typeof s.fix, 'string')
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('清单里有 fish / 通道 / 贴吧 / 放行 这几项', async () => {
  const dir = makeProfile([])
  try {
    const r = await inspectConnections({ profileDir: dir })
    const ids = r.steps.map((s) => s.id)
    for (const want of ['fish', 'channel', 'tieba', 'allow']) {
      assert.ok(ids.includes(want), `少了 ${want}`)
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('没装贴吧插件 → 那一步 ok=false 且给出补救', async () => {
  const dir = makeProfile([])
  try {
    const r = await inspectConnections({ profileDir: dir })
    const tieba = r.steps.find((s) => s.id === 'tieba')
    assert.equal(tieba.ok, false)
    assert.ok(tieba.fix.length > 0, '没给补救说明')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await t('「她的状态库」那一步是可选的（第一次用时还没建）', async () => {
  const dir = makeProfile([])
  const saved = process.env.DSH_FISH_HOME
  // 指到一个不存在的目录 → 模拟「她还没建状态库」
  process.env.DSH_FISH_HOME = join(dir, 'no-such-fish-home')
  try {
    const r = await inspectConnections({ profileDir: dir })
    const root = r.steps.find((s) => s.id === 'fish-root')
    assert.equal(root.optional, true)
    assert.equal(root.ok, false)
  } finally {
    if (saved === undefined) delete process.env.DSH_FISH_HOME
    else process.env.DSH_FISH_HOME = saved
    rmSync(dir, { recursive: true, force: true })
  }
})

await t('状态库存在时那一步是 ok 的', async () => {
  const dir = makeProfile([])
  const saved = process.env.DSH_FISH_HOME
  const fake = join(dir, 'fish-home')
  mkdirSync(fake, { recursive: true })
  process.env.DSH_FISH_HOME = fake
  try {
    const r = await inspectConnections({ profileDir: dir })
    const root = r.steps.find((s) => s.id === 'fish-root')
    assert.equal(root.ok, true)
  } finally {
    if (saved === undefined) delete process.env.DSH_FISH_HOME
    else process.env.DSH_FISH_HOME = saved
    rmSync(dir, { recursive: true, force: true })
  }
})

await t('放行那一步引用真实的工具名', async () => {
  const dir = makeProfile([])
  try {
    const r = await inspectConnections({ profileDir: dir })
    const allow = r.steps.find((s) => s.id === 'allow')
    assert.ok(allow.label.includes(TOOL_NAME))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

console.log(`\n通过 ${passed} · 失败 ${failed}`)
if (failed) {
  console.log('\n失败的：')
  for (const f of fails) console.log(`  ✗ ${f.name}\n    ${f.err?.message ?? f.err}`)
  process.exitCode = 1
}
