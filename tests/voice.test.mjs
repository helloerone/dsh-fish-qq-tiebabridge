/**
 * voice.test.mjs —— 语音转文字链路的单测
 *
 * 这一轮踩出来的坑，全在这里钉住：
 *
 *   1. NapCat 的 record 段三个字段的语义
 *      file = 文件名，path = 本地 SILK，url = 官方下载地址（下来是 AMR）
 *      → **必须 url 优先**：SILK ffmpeg 解不了，AMR 能读
 *
 *   2. QQ 的 .amr 后缀是历史惯性，实际是 SILK v3（文件头 `#!SILK_V3`）
 *      → 认 SILK 要看**文件头**，不能看后缀
 *
 *   3. fetch_ptt_text（QQ 官方转写）收的是**消息 id**，不是语音文件 id
 *
 *   4. 心跳（meta_event）不该混进消息统计，也不该挤掉「最近处理」
 */

import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { segmentsToText, normalizeEvent } from '../src/onebot/events.js'
import { isSilkFile, looksLikeSilkByName, fetchPttText } from '../src/core/silk.js'
import { isCanonicalWav, wrapCanonicalWav, SAMPLE_RATE } from '../src/core/hostasr.js'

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

const tmp = mkdtempSync(join(tmpdir(), 'fqb-voice-test-'))
try {
  console.log('\n=== record 段的字段语义（url 必须优先）===')

  await t('record 段：url 优先于 path（url 是 AMR，path 是 SILK）', () => {
    const r = segmentsToText([
      { type: 'record', data: { file: 'a8f9a62d.amr', path: 'C:\\x\\a8f9a62d.amr', url: 'https://x/y?fileid=z' } },
    ], '')
    assert.equal(r.records.length, 1)
    assert.equal(r.records[0], 'https://x/y?fileid=z', '必须拿 url，不是 path')
  })

  await t('record 段：没 url 时退回 path（本地文件）', () => {
    const r = segmentsToText([
      { type: 'record', data: { file: 'a8f9a62d.amr', path: 'C:\\x\\a8f9a62d.amr' } },
    ], '')
    assert.equal(r.records[0], 'C:\\x\\a8f9a62d.amr')
  })

  await t('record 段：只剩文件名时也收下（总比丢了好）', () => {
    const r = segmentsToText([{ type: 'record', data: { file: 'a8f9a62d.amr' } }], '')
    assert.equal(r.records[0], 'a8f9a62d.amr')
  })

  await t('record 段：正文留 [语音] 占位', () => {
    const r = segmentsToText([{ type: 'record', data: { file: 'x.amr' } }], '')
    assert.match(r.text, /\[语音\]/)
  })

  await t('image 段：url 优先于 path', () => {
    const r = segmentsToText([
      { type: 'image', data: { file: 'pic.jpg', path: 'C:\\x\\pic.jpg', url: 'https://x/pic.jpg' } },
    ], '')
    assert.equal(r.images[0], 'https://x/pic.jpg')
  })

  console.log('\n=== SILK 认文件头（不能看后缀）===')

  await t('是 SILK：文件头 #!SILK_V3', () => {
    const p = join(tmp, 'fake.amr')
    writeFileSync(p, Buffer.concat([Buffer.from([0x02]), Buffer.from('#!SILK_V3'), Buffer.from([0x13, 0x00])]))
    assert.equal(isSilkFile(p), true)
    assert.equal(looksLikeSilkByName(p), true, '后缀 .amr + 头是 SILK → 认出来')
  })

  await t('不是 SILK：真 AMR 的文件头 #!AMR', () => {
    const p = join(tmp, 'real.amr')
    writeFileSync(p, Buffer.from('#!AMR\n\fI', 'latin1'))
    assert.equal(isSilkFile(p), false, '真 AMR 不能当成 SILK')
    assert.equal(looksLikeSilkByName(p), false)
  })

  await t('不是 SILK：wav 后缀也不认', () => {
    const p = join(tmp, 'a.wav')
    writeFileSync(p, Buffer.from('RIFF....WAVEfmt '))
    assert.equal(looksLikeSilkByName(p), false)
  })

  console.log('\n=== fetch_ptt_text（QQ 官方转写）===')

  await t('成功：拿到 text', async () => {
    const calls = []
    const fake = async (action, params) => {
      calls.push({ action, params })
      return { ok: true, data: { text: '周五晚上聚餐，谁来？' }, error: '' }
    }
    const r = await fetchPttText(fake, '12345')
    assert.equal(r.ok, true)
    assert.equal(r.text, '周五晚上聚餐，谁来？')
    assert.equal(calls[0].action, 'fetch_ptt_text')
    assert.equal(calls[0].params.message_id, 12345, '纯数字要转成 Number')
  })

  await t('message_id 是字符串时原样传', async () => {
    const calls = []
    const fake = async (action, params) => {
      calls.push(params)
      return { ok: true, data: { text: 'abc' }, error: '' }
    }
    await fetchPttText(fake, 'abc-def')
    assert.equal(calls[0].message_id, 'abc-def')
  })

  await t('失败：NapCat 报错要如实返回（不能吞）', async () => {
    const fake = async () => ({ ok: false, data: null, error: 'retcode=1200 获取语音转文字结果失败' })
    const r = await fetchPttText(fake, '1')
    assert.equal(r.ok, false)
    assert.match(r.error, /1200/)
  })

  await t('失败：转写结果为空', async () => {
    const fake = async () => ({ ok: true, data: { text: '  ' }, error: '' })
    const r = await fetchPttText(fake, '1')
    assert.equal(r.ok, false)
    assert.match(r.error, /空/)
  })

  await t('没有 message_id 时不硬调', async () => {
    let called = false
    const fake = async () => { called = true; return { ok: true, data: { text: 'x' } } }
    const r = await fetchPttText(fake, '')
    assert.equal(r.ok, false)
    assert.equal(called, false)
  })

  console.log('\n=== 宿主语音服务要的 WAV 容器（16k 单声道 PCM16）===')

  await t('自己拼的 WAV 是合规的', () => {
    const pcm = Buffer.alloc(3200, 0) // 100ms
    const wav = wrapCanonicalWav(pcm)
    assert.equal(isCanonicalWav(wav), true)
  })

  await t('ffmpeg 那种带 LIST 的布局会被拒（所以要自己拼）', () => {
    // RIFF + WAVE + fmt(16) + LIST + data —— 服务只认 fmt 后直接 data
    const buf = Buffer.alloc(60)
    buf.write('RIFF', 0, 'ascii')
    buf.writeUInt32LE(buf.length - 8, 4)
    buf.write('WAVE', 8, 'ascii')
    buf.write('fmt ', 12, 'ascii')
    buf.writeUInt32LE(16, 16)
    buf.writeUInt16LE(1, 20)
    buf.writeUInt16LE(1, 22)
    buf.writeUInt32LE(SAMPLE_RATE, 24)
    buf.writeUInt16LE(16, 34)
    buf.write('LIST', 36, 'ascii')
    const bad = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    assert.equal(isCanonicalWav(bad), false)
  })

  await t('采样率不对要拒', () => {
    const pcm = Buffer.alloc(3200, 0)
    const wav = Buffer.from(wrapCanonicalWav(pcm))
    wav.writeUInt32LE(44100, 24) // 改成 44.1k
    assert.equal(isCanonicalWav(new Uint8Array(wav.buffer, wav.byteOffset, wav.byteLength)), false)
  })

  console.log('\n=== 归一后的消息带 message_id（fetch_ptt_text 要用）===')

  await t('normalizeEvent 把 message_id 带出来', () => {
    const n = normalizeEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: '10001',
      user_id: '10000',
      message_id: 1805165975,
      message: [{ type: 'record', data: { file: 'x.amr' } }],
      sender: { user_id: 10000, nickname: '大肥鱼' },
    }, {})
    assert.equal(n.ok, true)
    assert.equal(n.msg.messageId, '1805165975')
  })

  console.log('\n=== 心跳不混进消息统计 ===')

  await t('meta_event 被归一拒绝（所以上层能单独分流）', () => {
    const n = normalizeEvent({ post_type: 'meta_event', meta_event_type: 'heartbeat' }, {})
    assert.equal(n.ok, false)
    assert.match(n.why, /非消息事件/)
  })
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) {
  for (const f of fails) console.log(`  - ${f.name}\n    ${f.err?.stack ?? f.err}`)
  process.exit(1)
}
