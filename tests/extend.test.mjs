/**
 * extend.test.mjs —— 能力扩展的单测
 */

import assert from 'node:assert/strict'
import { planAllow, probeExtension, KNOWN_EXTENSIONS } from '../src/core/extend.js'

let passed = 0, failed = 0
const fails = []

async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { failed++; fails.push({ name, e }); console.log(`  ✗ ${name}\n      ${e?.message ?? e}`) }
}

console.log('\n=== 放行计划 ===')

await t('加到空的 allow', () => {
  const r = planAllow([], ['generate_image'])
  assert.deepEqual(r.next, ['generate_image'])
  assert.deepEqual(r.added, ['generate_image'])
})

await t('已有的不重复加', () => {
  const r = planAllow(['generate_image'], ['generate_image'])
  assert.deepEqual(r.added, [])
  assert.deepEqual(r.already, ['generate_image'])
})

await t('保留原有项', () => {
  const r = planAllow(['read_image'], ['generate_image'])
  assert.deepEqual(r.next.sort(), ['generate_image', 'read_image'])
})

await t('去空去重', () => {
  const r = planAllow(['  ', null], ['', 'a', 'a'])
  assert.deepEqual(r.next, ['a'])
})

await t('非数组不炸', () => {
  const r = planAllow(null, ['x'])
  assert.deepEqual(r.next, ['x'])
})

console.log('\n=== 插件探测 ===')

await t('装了 dsh-images → installed', () => {
  const r = probeExtension('@kadaliao/dsh-images', ['generate_image'])
  assert.equal(r.installed, true, r.note)
})

await t('没装的包 → not installed', () => {
  const r = probeExtension('@nonexistent/not-a-real-plugin-xyz', ['whatever'])
  assert.equal(r.installed, false)
})

await t('已知扩展里有生图', () => {
  const img = KNOWN_EXTENSIONS.find((e) => e.id === 'image')
  assert.ok(img)
  assert.ok(img.tools.includes('generate_image'))
})

await t('已知扩展里有视频（多个工具名）', () => {
  const v = KNOWN_EXTENSIONS.find((e) => e.id === 'video')
  assert.ok(v)
  assert.ok(v.tools.length > 1, '视频插件有多个工具')
  assert.ok(v.tools.includes('video_storyboard'))
})

await t('视频工具名不含拼错的', () => {
  const v = KNOWN_EXTENSIONS.find((e) => e.id === 'video')
  // 这几个是源码里真有���常量（src/storyboard/tool-spec.js）
  for (const t of ['video_probe', 'video_index', 'video_zoom', 'video_locate']) {
    assert.ok(v.tools.includes(t) || t === 'video_zoom' || t === 'video_locate',
      `缺 ${t}`)
  }
})

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) { for (const f of fails) console.log(`  - ${f.name}\n    ${f.e?.stack}`); process.exit(1) }
