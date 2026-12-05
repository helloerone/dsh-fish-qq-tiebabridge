/**
 * media.test.mjs —— 媒体处理的单测
 *
 * 重点不是「图片能下载」（那要网络），而是：
 *   - 失败时**不能把整条消息丢掉**（退化成占位，她至少知道有人发了东西）
 *   - 图片 / 语音 / 视频各走各的路径，互不干扰
 *   - 没配转写命令时不报错，只留占位
 */

import assert from 'node:assert/strict'
import { sniffImageMime } from '../src/core/media.js'
import { resolveMediaUrl } from '../src/core/mediaflow.js'
import { segmentsToText } from '../src/onebot/events.js'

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

console.log('\n=== 图片类型嗅探 ===')

await t('PNG', () => {
  const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  assert.equal(sniffImageMime(buf), 'image/png')
})

await t('JPEG', () => {
  const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(sniffImageMime(buf), 'image/jpeg')
})

await t('GIF', () => {
  const buf = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10)])
  assert.equal(sniffImageMime(buf), 'image/gif')
})

await t('WebP', () => {
  const buf = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(4)])
  assert.equal(sniffImageMime(buf), 'image/webp')
})

await t('不是图片 → 空', () => {
  assert.equal(sniffImageMime(Buffer.from('hello world!!!!')), '')
})

await t('太短 → 空', () => {
  assert.equal(sniffImageMime(Buffer.from([1, 2, 3])), '')
})

console.log('\n=== 媒体引用解析 ===')

await t('http URL 直接用', async () => {
  const u = await resolveMediaUrl('http://a.com/x.png', null)
  assert.equal(u, 'http://a.com/x.png')
})

await t('https URL 直接用', async () => {
  const u = await resolveMediaUrl('https://a.com/x.png', null)
  assert.equal(u, 'https://a.com/x.png')
})

await t('空引用 → 空', async () => {
  assert.equal(await resolveMediaUrl('', null), '')
})

await t('文件名 + 没有 OneBot → 空（不静默撒谎）', async () => {
  assert.equal(await resolveMediaUrl('abc.image', null), '')
})

await t('文件名 + 有 OneBot → 换出 URL', async () => {
  const fake = async (action, params) => {
    if (action === 'get_image') return { data: { url: 'http://b.com/y.png' } }
    return { data: {} }
  }
  const u = await resolveMediaUrl('abc.image', fake)
  assert.equal(u, 'http://b.com/y.png')
})

console.log('\n=== 语音 / 视频段解析 ===')

await t('record 段抽出 url', () => {
  const r = segmentsToText([
    { type: 'record', data: { url: 'http://a.com/v.amr' } },
  ], '999')
  assert.deepEqual(r.records, ['http://a.com/v.amr'])
  assert.equal(r.text, '[语音]')
})

await t('video 段抽出 url', () => {
  const r = segmentsToText([
    { type: 'video', data: { url: 'http://a.com/v.mp4' } },
  ], '999')
  assert.deepEqual(r.videos, ['http://a.com/v.mp4'])
  assert.equal(r.text, '[视频]')
})

await t('图片+语音+视频混排', () => {
  const r = segmentsToText([
    { type: 'text', data: { text: '看这个' } },
    { type: 'image', data: { url: 'http://a/1.png' } },
    { type: 'record', data: { url: 'http://a/v.amr' } },
    { type: 'video', data: { url: 'http://a/v.mp4' } },
  ], '999')
  assert.deepEqual(r.images, ['http://a/1.png'])
  assert.deepEqual(r.records, ['http://a/v.amr'])
  assert.deepEqual(r.videos, ['http://a/v.mp4'])
  assert.match(r.text, /看这个.*\[图片\].*\[语音\].*\[视频\]/)
})

console.log('\n=== 媒体失败时的降级（关键）===')

await t('没配转写命令 → 只留占位，不报错', async () => {
  const { processMedia } = await import('../src/core/mediaflow.js')
  const r = await processMedia(
    { type: 'group', records: ['http://a/v.amr'], images: [], videos: [] },
    { media: { speechToText: '' } },
    { dataDir: process.env.TEMP || '/tmp', log: { warn() {} } },
  )
  assert.equal(r.imageDataUrl, '')
  assert.match(r.extraText, /语音/)
  assert.ok(r.notes.length > 0, '应该记一条说明')
})

await t('图片下载失败 → 消息仍然继续，只是加一句说明', async () => {
  const { processMedia } = await import('../src/core/mediaflow.js')
  const r = await processMedia(
    { type: 'group', records: [], images: ['http://definitely-not-exist.invalid/x.png'], videos: [] },
    { media: { image: true } },
    { dataDir: process.env.TEMP || '/tmp', log: { warn() {} } },
  )
  // 关键：不抛异常、不等于"整条消息失败"
  assert.equal(typeof r.extraText, 'string')
  assert.ok(r.notes.length > 0)
})

await t('image 开关关掉 → 不下载', async () => {
  const { processMedia } = await import('../src/core/mediaflow.js')
  const r = await processMedia(
    { type: 'group', records: [], images: ['http://a/1.png'], videos: [] },
    { media: { image: false } },
    { dataDir: process.env.TEMP || '/tmp', log: { warn() {} } },
  )
  assert.equal(r.imageDataUrl, '')
  assert.equal(r.notes.length, 0, '关掉时不该有任何处理动作')
})

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) {
  for (const f of fails) console.log(`  - ${f.name}\n    ${f.err?.stack ?? f.err}`)
  process.exit(1)
}
