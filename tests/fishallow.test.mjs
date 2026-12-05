/**
 * fishallow.test.mjs —— 能力放行通道的单测
 *
 * 盯的是三件事：
 * 1. 名字校验：拼错的工具名不能被放行（fish 会静默剔除，用户却以为成功了）
 * 2. 拿不到名册时不冒充结论（sure=false）
 * 3. 写盘是原子的，且只做加法
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkNames, writeFishAllow, readFishAllow, resolveFishModule, findProfileDir } from '../src/core/fishallow.js'

let passed = 0, failed = 0
const fails = []

async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { failed++; fails.push({ name, e }); console.log(`  ✗ ${name}\n      ${e?.message ?? e}`) }
}

console.log('\n=== 名字校验 ===')

await t('名册里的名字算 ok', () => {
  const r = checkNames(['generate_image'], ['generate_image', 'read_image'])
  assert.deepEqual(r.ok, ['generate_image'])
  assert.deepEqual(r.unknown, [])
  assert.equal(r.sure, true)
})

await t('名册外的名字被判 unknown', () => {
  const r = checkNames(['generate_image', 'video_watch'], ['generate_image'])
  assert.deepEqual(r.ok, ['generate_image'])
  assert.deepEqual(r.unknown, ['video_watch'])
  assert.equal(r.sure, true)
})

await t('拿不到名册 → sure=false，不冒充结论', () => {
  const r = checkNames(['generate_image'], null)
  assert.deepEqual(r.ok, ['generate_image'])
  assert.deepEqual(r.unknown, [])
  assert.equal(r.sure, false, 'sure 必须为 false')
})

await t('空名册数组也当成「不知道」', () => {
  const r = checkNames(['a'], [])
  assert.equal(r.sure, false)
})

await t('去空白、去空串', () => {
  const r = checkNames(['  a  ', '', '   ', null], ['a', 'b'])
  assert.deepEqual(r.ok, ['a'])
})

await t('非数组不炸', () => {
  const r = checkNames(null, ['a'])
  assert.deepEqual(r.ok, [])
})

console.log('\n=== 写盘 ===')

const root = mkdtempSync(join(tmpdir(), 'fqb-fishallow-'))
const cfgPath = join(root, 'config.json')
writeFileSync(cfgPath, JSON.stringify({
  tools: { preset: 'standard', restrict: true, allow: ['read_image'] },
  other: { keep: true },
}, null, 2), 'utf8')

await t('加进去只做加法，原有的不动', () => {
  const r = writeFishAllow(['generate_image'], root)
  assert.equal(r.ok, true)
  assert.deepEqual(r.added, ['generate_image'])
  assert.deepEqual(r.next.sort(), ['generate_image', 'read_image'])
})

await t('重复加不加第二遍', () => {
  const r = writeFishAllow(['generate_image'], root)
  assert.deepEqual(r.added, [])
  assert.equal(r.next.length, 2)
})

await t('别的配置键没被改坏', () => {
  const j = JSON.parse(readFileSync(cfgPath, 'utf8'))
  assert.equal(j.tools.preset, 'standard')
  assert.equal(j.tools.restrict, true)
  assert.deepEqual(j.other, { keep: true })
})

await t('读回来与写进去的一致', () => {
  const cur = readFishAllow(root)
  assert.deepEqual(cur.sort(), ['generate_image', 'read_image'])
})

await t('没有临时文件残留', () => {
  assert.equal(existsSync(cfgPath + '.tmp-fish-qq-bridge'), false)
})

await t('allow 原本不是数组时也不炸', () => {
  const r2 = mkdtempSync(join(tmpdir(), 'fqb-fishallow2-'))
  writeFileSync(join(r2, 'config.json'), JSON.stringify({ tools: { allow: '坏了' } }), 'utf8')
  const r = writeFishAllow(['generate_image'], r2)
  assert.equal(r.ok, true)
  assert.deepEqual(r.next, ['generate_image'])
  rmSync(r2, { recursive: true, force: true })
})

await t('配置文件坏了 → 报错而不是写坏文件', () => {
  const r3 = mkdtempSync(join(tmpdir(), 'fqb-fishallow3-'))
  writeFileSync(join(r3, 'config.json'), '{ 这不是 JSON', 'utf8')
  const r = writeFishAllow(['x'], r3)
  assert.equal(r.ok, false)
  assert.ok(r.error)
  // 原文没被动过
  assert.equal(readFileSync(join(r3, 'config.json'), 'utf8'), '{ 这不是 JSON')
  rmSync(r3, { recursive: true, force: true })
})

await t('配置文件不存在 → 报错，不凭空造一个', () => {
  const r4 = mkdtempSync(join(tmpdir(), 'fqb-fishallow4-'))
  const r = writeFishAllow(['x'], r4)
  assert.equal(r.ok, false)
  rmSync(r4, { recursive: true, force: true })
})

console.log('\n=== 找 fish 的模块 ===')

await t('找得到 profile 目录', () => {
  const d = findProfileDir()
  if (d) {
    assert.ok(d.includes('profiles'))
  } else {
    console.log('      （这台机器上没找到装了 fish 的 profile，跳过）')
  }
})

await t('resolveFishModule 返回绝对路径且存在', () => {
  const p = resolveFishModule()
  if (p) {
    assert.ok(p.includes('@ssamurias'), p)
    assert.ok(existsSync(p), p)
    // 必须是绝对路径：否则 import 会开出第二个模块实例，改的是另一份状态
    assert.ok(p.includes(':') || p.startsWith('/'), p)
  } else {
    console.log('      （这台机器上没找到 fish 模块，跳过）')
  }
})

rmSync(root, { recursive: true, force: true })

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) { for (const f of fails) console.log(`  - ${f.name}\n    ${f.e?.stack}`); process.exit(1) }
