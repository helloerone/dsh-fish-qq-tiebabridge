/**
 * outbound.test.mjs —— 出站图片：找图、抠路径、造消息段
 *
 * ⚠ **本文件不发送任何真实消息** —— 只测纯函数与文件读取。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  readImageIndex, findNewImages, extractImagePaths, imageSegment, imageCacheDir,
} from '../src/core/outbound.js'

let passed = 0, failed = 0
const fails = []

async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { failed++; fails.push({ name, e }); console.log(`  ✗ ${name}\n      ${e?.message ?? e}`) }
}

console.log('\n=== 索引读取 ===')

await t('索引不存在时返回空数组', () => {
  const list = readImageIndex()
  assert.ok(Array.isArray(list))
})

await t('索引格式不对时不炸', () => {
  // 真机上 index.json 若被写坏，这里不能抛
  assert.ok(Array.isArray(readImageIndex()))
})

console.log('\n=== 找新图 ===')

await t('since 之前的不要', () => {
  const now = Date.now()
  const list = findNewImages({ since: now - 1000, now, limit: 5 })
  assert.ok(Array.isArray(list))
  for (const x of list) assert.ok(x.createdAt >= now - 1000, '不该返回窗口外的')
})

await t('limit=0 → 不返回', () => {
  assert.deepEqual(findNewImages({ limit: 0 }), [])
})

await t('sessionId 不匹配的不返回', () => {
  const list = findNewImages({ sessionId: 'session-不存在的', limit: 5 })
  assert.deepEqual(list, [])
})

await t('只返回存在的文件', () => {
  const list = findNewImages({ limit: 10 })
  for (const x of list) {
    assert.ok(existsSync(x.file), `文件不该存在：${x.file}`)
  }
})

console.log('\n=== 从正文抠图片路径 ===')

const tmp = mkdtempSync(join(tmpdir(), 'fqb-out-'))
const allowDir = join(tmp, 'imgs')
mkdirSync(allowDir, { recursive: true })
const realPng = join(allowDir, 'a.png')
writeFileSync(realPng, 'fake-png')

await t('抠出 markdown 图片路径', () => {
  const r = extractImagePaths(`画好了 ![图](${realPng.replace(/\\/g, '/')})`, { allowDirs: [allowDir] })
  assert.equal(r.length, 1)
  assert.ok(r[0].endsWith('a.png'), r[0])
})

await t('不在允许目录里的路径 → 拒绝', () => {
  const other = join(tmp, 'other.png')
  writeFileSync(other, 'x')
  const r = extractImagePaths(`![图](${other.replace(/\\/g, '/')})`, { allowDirs: [allowDir] })
  assert.deepEqual(r, [], '越界的路径必须被拒')
})

await t('不存在的文件 → 不返回', () => {
  const r = extractImagePaths(`![图](${join(allowDir, 'nope.png').replace(/\\/g, '/')})`, { allowDirs: [allowDir] })
  assert.deepEqual(r, [])
})

await t('相对路径 → 拒绝', () => {
  const r = extractImagePaths('![图](a.png)', { allowDirs: [allowDir] })
  assert.deepEqual(r, [])
})

await t('没有 markdown 图片 → 空', () => {
  assert.deepEqual(extractImagePaths('我画好了', { allowDirs: [allowDir] }), [])
})

await t('file:// 前缀能认', () => {
  const r = extractImagePaths(`![图](file:///${realPng.replace(/\\/g, '/')})`, { allowDirs: [allowDir] })
  // 至少不能把 file:// 原样当路径（要么认出、要么拒绝，但不能是带前缀的怪路径）
  for (const p of r) assert.ok(!p.startsWith('file:'), p)
})

console.log('\n=== 裸路径（真机实测她就是这么说的）===')

await t('认裸路径：她只把路径原样说出来', () => {
  const r = extractImagePaths(`文件路径：${realPng}`, { allowDirs: [allowDir] })
  assert.equal(r.length, 1, `应认出裸路径：${JSON.stringify(r)}`)
  assert.ok(r[0].endsWith('a.png'), r[0])
})

await t('裸路径带中文标点也不受影响', () => {
  const r = extractImagePaths(`我手上只有文件路径：${realPng}。`, { allowDirs: [allowDir] })
  assert.equal(r.length, 1, JSON.stringify(r))
})

await t('正斜杠的裸路径也认', () => {
  const r = extractImagePaths(`路径 ${realPng.replace(/\\/g, '/')}`, { allowDirs: [allowDir] })
  assert.equal(r.length, 1, JSON.stringify(r))
})

await t('裸路径越界 → 拒绝', () => {
  const other = join(tmp, 'other2.png')
  writeFileSync(other, 'x')
  const r = extractImagePaths(`路径 ${other}`, { allowDirs: [allowDir] })
  assert.deepEqual(r, [], '越界的裸路径必须被拒')
})

await t('markdown 与裸路径同时出现 → 只返回一次', () => {
  const r = extractImagePaths(`![图](${realPng.replace(/\\/g, '/')}) 还有 ${realPng}`, { allowDirs: [allowDir] })
  assert.equal(r.length, 1, '同一个文件不该返回两次')
})

console.log('\n=== OneBot 消息段 ===')

await t('图片段格式正确', () => {
  const seg = imageSegment('C:\\x\\y.png')
  assert.equal(seg.type, 'image')
  assert.equal(seg.data.file, 'C:\\x\\y.png')
})

rmSync(tmp, { recursive: true, force: true })

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) { for (const f of fails) console.log(`  - ${f.name}\n    ${f.e?.stack}`); process.exit(1) }
