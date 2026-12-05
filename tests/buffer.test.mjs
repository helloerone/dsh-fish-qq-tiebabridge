/**
 * buffer.test.mjs —— 群消息缓冲 + 上文拼接 + 唤醒词匹配
 *
 * 盯的是三件事：
 * 1. 缓冲只留最近 N 条，且能跳过「当前这条」
 * 2. 上文拼接里**不能出现 owner 语义**（认人铁律）
 * 3. 唤醒词：全半角、大小写、@ 标记剥离
 */

import assert from 'node:assert/strict'
import { createGroupBuffer, matchKeyword, foldWidth, stripAtMarks } from '../src/core/buffer.js'

let passed = 0, failed = 0
const fails = []

async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { failed++; fails.push({ name, e }); console.log(`  ✗ ${name}\n      ${e?.message ?? e}`) }
}

const KEY = 'qq-group:<群号>'

console.log('\n=== 缓冲 ===')

await t('存进去能取到', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: '老张', text: '今天天气不错' })
  const r = b.recent(KEY, { count: 5 })
  assert.equal(r.length, 1)
  assert.equal(r[0].speaker, '老张')
})

await t('空文本不存', () => {
  const b = createGroupBuffer()
  assert.equal(b.push(KEY, { speaker: 'x', text: '   ' }), false)
  assert.equal(b.recent(KEY, { count: 5 }).length, 0)
})

await t('只留最近 N 条', () => {
  const b = createGroupBuffer({ keep: 3 })
  for (let i = 1; i <= 6; i++) b.push(KEY, { speaker: 'x', text: `第${i}句` })
  const r = b.recent(KEY, { count: 10 })
  assert.equal(r.length, 3)
  assert.equal(r[0].text, '第4句')
  assert.equal(r[2].text, '第6句')
})

await t('count=0 → 不取', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: 'x', text: '一句' })
  assert.equal(b.recent(KEY, { count: 0 }).length, 0)
})

await t('excludeAt 能跳过「当前这条」', () => {
  const b = createGroupBuffer()
  const at = Date.now()
  b.push(KEY, { speaker: 'a', text: '上文', at })
  b.push(KEY, { speaker: 'b', text: '当前这条', at: at + 1 })
  const r = b.recent(KEY, { count: 5, excludeAt: at + 1 })
  assert.equal(r.length, 1)
  assert.equal(r[0].text, '上文')
})

await t('过期的不要（maxAgeMs）', () => {
  const b = createGroupBuffer({ maxAgeMs: 1000 })
  const now = Date.now()
  b.push(KEY, { speaker: 'a', text: '很久以前', at: now - 60_000 })
  b.push(KEY, { speaker: 'b', text: '刚刚', at: now })
  const r = b.recent(KEY, { count: 5, now })
  assert.equal(r.length, 1)
  assert.equal(r[0].text, '刚刚')
})

await t('按时间从旧到新排', () => {
  const b = createGroupBuffer()
  const now = Date.now()
  b.push(KEY, { speaker: 'a', text: '第一', at: now - 2000 })
  b.push(KEY, { speaker: 'b', text: '第二', at: now - 1000 })
  const r = b.recent(KEY, { count: 5, now })
  assert.deepEqual(r.map((x) => x.text), ['第一', '第二'])
})

console.log('\n=== 上文拼接（认人铁律）===')

await t('拼出「谁说了什么」', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: '老张', text: '天气不错' })
  b.push(KEY, { speaker: '琉璃', text: '+1' })
  const { text, count } = b.buildContext(KEY, { count: 5 })
  assert.equal(count, 2)
  assert.ok(text.includes('老张：天气不错'), text)
  assert.ok(text.includes('琉璃：+1'), text)
})

await t('⚠ 上文里不出现 owner 语义词', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: '主人', text: '我说一句', isOwner: true })
  const { text } = b.buildContext(KEY, { count: 5 })
  // 上文只是正文里的文本，fish 会把整段当群友的话 —— 不能出现 owner/主人 这类标记
  assert.ok(!/\bowner\b/i.test(text), text)
  assert.ok(!text.includes('主人是'), text)
  assert.ok(!text.includes('owner:'), text)
})

await t('主人说的话**可以**出现在上文里（用户要求）', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: '测试用户', text: '这个话题我熟', isOwner: true })
  const { text } = b.buildContext(KEY, { count: 5 })
  assert.ok(text.includes('这个话题我熟'), text)
})

await t('每行都标明说话人', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: '甲', text: '一' })
  b.push(KEY, { speaker: '乙', text: '二' })
  const { text } = b.buildContext(KEY, { count: 5 })
  const lines = text.split('\n').filter((l) => l.includes('：') && !l.startsWith('（') && !l.startsWith('——'))
  assert.equal(lines.length, 2)
  assert.ok(lines[0].startsWith('甲：'), text)
})

await t('超长的单行会截断', () => {
  const b = createGroupBuffer()
  b.push(KEY, { speaker: 'x', text: '长'.repeat(500) })
  const { text } = b.buildContext(KEY, { count: 5, maxCharsPerLine: 50 })
  assert.ok(text.includes('…'), '超长应截断')
})

await t('没有上文时返回空串', () => {
  const b = createGroupBuffer()
  const { text, count } = b.buildContext(KEY, { count: 5 })
  assert.equal(text, '')
  assert.equal(count, 0)
})

console.log('\n=== 全半角折叠 ===')

await t('全角字母 → 半角', () => {
  assert.equal(foldWidth('ＡＩ'), 'ai')
})

await t('全角逗号 → 半角', () => {
  assert.equal(foldWidth('鱼，'), '鱼,')
})

await t('全角空格 → 半角空格', () => {
  assert.equal(foldWidth('鱼　鱼'), '鱼 鱼')
})

await t('中文不受影响', () => {
  assert.equal(foldWidth('大肥鱼'), '大肥鱼')
})

console.log('\n=== 唤醒词匹配 ===')

await t('命中普通关键词', () => {
  const r = matchKeyword('鱼，在吗', ['鱼'])
  assert.equal(r.hit, true)
  assert.equal(r.word, '鱼')
})

await t('多个关键词任一命中', () => {
  assert.equal(matchKeyword('大肥鱼在吗', ['鱼', '大肥鱼']).hit, true)
  assert.equal(matchKeyword('有人在吗', ['鱼', '大肥鱼']).hit, false)
})

await t('逗号分隔的关键词串', () => {
  const r = matchKeyword('ai 来一下', '鱼，大肥鱼，ai')
  assert.equal(r.hit, true)
  assert.equal(r.word, 'ai')
})

await t('全角逗号分隔也能拆', () => {
  const r = matchKeyword('来一下', '鱼，大肥鱼，ai')
  assert.equal(r.hit, false, '不含关键词就不该命中')
  const r2 = matchKeyword('ai', '鱼，大肥鱼，ai')
  assert.equal(r2.hit, true)
})

await t('不分大小写', () => {
  assert.equal(matchKeyword('AI 帮忙', ['ai']).hit, true)
  assert.equal(matchKeyword('ai 帮忙', ['AI']).hit, true)
})

await t('全角关键词也能命中半角正文', () => {
  assert.equal(matchKeyword('ai 帮忙', ['ＡＩ']).hit, true)
})

await t('空关键词列表 → 不启用', () => {
  assert.equal(matchKeyword('随便什么', []).hit, false)
  assert.equal(matchKeyword('随便什么', '').hit, false)
})

await t('正文里的 @ 标记会被剥掉后再匹配', () => {
  // 「@<机器人昵称>」里的「<机器人昵称>」不该因为 @ 标记被当成两次命中
  const stripped = stripAtMarks('@<机器人昵称> 在吗')
  assert.equal(stripped, '在吗')
  assert.equal(matchKeyword(stripped, ['测试机器人']).hit, false)
})

await t('stripAtMarks 不误伤普通文本', () => {
  assert.equal(stripAtMarks('你好'), '你好')
  // 邮箱里的 @ 不是 QQ 的 @ 段，不能动
  assert.equal(stripAtMarks('a@b.com'), 'a@b.com')
})

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) { for (const f of fails) console.log(`  - ${f.name}\n    ${f.e?.stack}`); process.exit(1) }
