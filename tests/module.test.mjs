/**
 * module.test.mjs —— 模块（贴吧素材）的单测
 *
 * 重点不是「能不能连上贴吧」（那要网络），而是：
 *   - 素材**形状对不对**（fish 的素材契约：source/key/kind/quotes 那些硬规矩）
 *   - **原话一个字都不改**（契约的硬要求）
 *   - 失败时**不丢消息**（模块坏了只影响素材，不影响 QQ 转发）
 *   - 渲染出来的东西**说清楚是别人的话**（不然她可能当成自己的判断）
 */

import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  buildMaterial, renderMaterial, locateTiebaMcp, createTiebaMaterials,
  MODULE_INFO, SOURCE_NAME, CONTRACT_VERSION, threadUrl,
} from '../src/modules/tieba-materials.js'
import {
  templatesOf, fill, renderWithTemplates, renderDigest, DEFAULT_TEMPLATES,
} from '../src/modules/templates.js'
import { toJsonSchema, renderThreadList, TOOL_NAME } from '../src/modules/tieba-tool.js'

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

console.log('\n=== 素材契约的形状（fish lib/contract.js 的硬规矩）===')

await t('source 与 key 都在（缺一样整条不收）', () => {
  const m = buildMaterial({
    tid: '11191100124',
    title: '标题',
    hotFloors: [{ floor: 1, text: '一句话', likes: 10 }],
  })
  assert.equal(m.source, SOURCE_NAME)
  assert.ok(m.key, 'key 必填')
  assert.equal(m.key, threadUrl('11191100124'))
})

await t('kind 是 opinion（贴吧是别人的话，不是可核对的事实）', () => {
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: 'abc' }] })
  assert.equal(m.kind, 'opinion')
})

await t('dshFishMaterial 版本号对', () => {
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: 'abc' }] })
  assert.equal(m.dshFishMaterial, CONTRACT_VERSION)
})

await t('facts 与 quotes 至少要有一个（都没有算空素材）', () => {
  const empty = buildMaterial({ tid: '1', hotFloors: [] })
  assert.equal(empty, null, '没有高赞回复就该是 null')
})

await t('原话一个字都不改（只裁首尾空白）', () => {
  const raw = '  说难听点，在b，贴有些时候鱼一出现的，养鱼佬就不是跟话题聊天  '
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: raw, likes: 3 }] })
  assert.equal(m.quotes[0].text, raw.trim(), '中间的空格、标点都不能动')
})

await t('每条原话都带出处链接（可核对）', () => {
  const m = buildMaterial({ tid: '999', hotFloors: [{ text: '一句话' }] })
  assert.equal(m.quotes[0].url, threadUrl('999'))
})

await t('原话超 500 字不收（契约上限）', () => {
  const long = '啊'.repeat(600)
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: long }] })
  assert.equal(m, null, '超长的原话会被丢光 → 整条不收')
})

await t('重复原话去重', () => {
  const m = buildMaterial({
    tid: '1',
    hotFloors: [{ text: '同一句' }, { text: '同一句' }, { text: '另一句' }],
  })
  assert.equal(m.quotes.length, 2)
})

await t('原话数量不超过 maxQuotes', () => {
  const hot = Array.from({ length: 20 }, (_, i) => ({ text: `第${i}句不一样的话`, likes: i }))
  const m = buildMaterial({ tid: '1', hotFloors: hot }, { maxQuotes: 3 })
  assert.equal(m.quotes.length, 3)
})

await t('没有 tid 就不收', () => {
  assert.equal(buildMaterial({ hotFloors: [{ text: 'abc' }] }), null)
})

console.log('\n=== 渲染：说清楚是别人的话 ===')

await t('渲染出来说清楚「不是她说的、也不是用户说的」', () => {
  const m = buildMaterial({ tid: '1', title: '某个帖子', hotFloors: [{ text: '原话在这里', likes: 9 }] })
  const text = renderMaterial(m)
  assert.match(text, /不是你/, '必须让她知道这不是用户的话')
  assert.match(text, /也不是我说的/, '也必须让她知道这不是她自己的话')
  assert.match(text, /原话在这里/)
  assert.match(text, /9 赞/)
  assert.match(text, /tieba\.baidu\.com/, '出处链接要给')
})

await t('渲染 null 不炸', () => {
  assert.equal(renderMaterial(null), '')
})

console.log('\n=== 失败不丢消息 ===')

await t('插件不在位 → availability() 返回 false，不抛', () => {
  const mod = createTiebaMaterials({ home: '/definitely/not/here' })
  const ok = mod.availability()
  assert.equal(ok, false)
  assert.match(mod.diag.reason, /没找到/)
})

await t('插件不在位 → pick() 走降级，不抛', async () => {
  const mod = createTiebaMaterials({ home: '/definitely/not/here' })
  const r = await mod.pick({ bars: ['大肥鱼'] })
  assert.equal(r.ok, false)
  assert.equal(r.material, null)
  assert.ok(r.why, '要说明为什么没有')
})

await t('没有配吧名 → 降级', async () => {
  const mod = createTiebaMaterials({ home: '/definitely/not/here' })
  const r = await mod.pick({ bars: [] })
  assert.equal(r.ok, false)
})

await t('渲染空的 pending → 空串（正文不会被塞空白）', () => {
  const mod = createTiebaMaterials({})
  assert.equal(mod.renderPending(), '')
})

console.log('\n=== 模板（文案都能改）===')

await t('默认模板里有交代句、便条、工具交代、原话排版', () => {
  const t2 = templatesOf({})
  assert.ok(t2.intro)
  assert.ok(t2.digest)
  assert.ok(t2.toolIntro)
  assert.ok(t2.quoteLine)
})

await t('用户配的模板覆盖默认值', () => {
  const t2 = templatesOf({ tieba: { templates: { intro: '自定义的交代' } } })
  assert.equal(t2.intro, '自定义的交代')
  assert.equal(t2.digest, DEFAULT_TEMPLATES.digest, '没配的那项保留默认')
})

await t('模板填空：{count} {source} 都被替换', () => {
  const out = fill('今天在{source}刷到 {count} 条', { source: '贴吧', count: 3 })
  assert.equal(out, '今天在贴吧刷到 3 条')
})

await t('模板填空：没给的占位符变空串（不留 {x}）', () => {
  const out = fill('a{b}c', {})
  assert.equal(out, 'ac')
})

await t('模板填空：用户把 intro 清空 → 那段就没了', () => {
  const t2 = templatesOf({ tieba: { templates: { intro: '' } } })
  assert.equal(t2.intro, '')
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: '原话' }] })
  const text = renderWithTemplates(m, t2)
  assert.doesNotMatch(text, /不是你说/, '清空了就不该有交代句')
})

await t('便条：有东西时用 digest，没东西时用 digestEmpty', () => {
  const t2 = templatesOf({})
  assert.match(renderDigest(3, t2), /3 条/)
  assert.match(renderDigest(0, t2), /没刷到什么/)
})

await t('渲染时用上了模板的 quoteLine', () => {
  const t2 = templatesOf({ tieba: { templates: { quoteLine: '>> {text}' } } })
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: '原话', likes: 5 }] })
  const text = renderWithTemplates(m, t2)
  assert.match(text, />> 原话/)
})

console.log('\n=== 她自己翻的工具（tieba_look）===')

await t('toJsonSchema 翻出标准 JSON Schema（provider 才收）', () => {
  const s = toJsonSchema({ what: { type: 'string', required: true, enum: ['home'] } })
  assert.equal(s.type, 'object')
  assert.ok(s.properties.what)
  assert.deepEqual(s.required, ['what'])
})

await t('toJsonSchema 幂等：已经是标准形态就原样返回', () => {
  const std = { type: 'object', properties: { a: { type: 'string' } } }
  assert.equal(toJsonSchema(std), std)
})

await t('工具名是 tieba_look（名字错会被 fish 静默剔除）', () => {
  assert.equal(TOOL_NAME, 'tieba_look')
})

await t('帖子清单排版：标题 + 链接都在', () => {
  const text = renderThreadList([{ id: '123', title: '标题', reply: 45 }])
  assert.match(text, /标题/)
  assert.match(text, /45 回复/)
  assert.match(text, /tieba\.baidu\.com\/p\/123/)
})

console.log('\n=== 后台安静刷（照 fish 刷 B 站那套）===')

await t('quietBrowse 在插件不在位时降级，不抛', async () => {
  const mod = createTiebaMaterials({ home: '/definitely/not/here' })
  const r = await mod.quietBrowse({ bars: ['大肥鱼'] })
  assert.equal(r.ok, false)
  assert.equal(r.count, 0)
})

await t('没配吧名 → 安静刷降级', async () => {
  const mod = createTiebaMaterials({ home: '/definitely/not/here' })
  const r = await mod.quietBrowse({ bars: [] })
  assert.equal(r.ok, false)
})

await t('池子空时 pickedToday 返回空数组', () => {
  const mod = createTiebaMaterials({})
  assert.deepEqual(mod.pickedToday(), [])
})

console.log('\n=== 找插件的位置 ===')

await t('locateTiebaMcp 找得到时会给出 found', () => {
  const loc = locateTiebaMcp({})
  // 本机装了 dsh-tieba-dive → 应该找得到
  assert.equal(typeof loc.found, 'boolean')
  assert.ok(loc.path.endsWith('mcp-server.mjs'), '路径应该指向 mcp-server.mjs')
})

await t('locateTiebaMcp 找不到时 found=false', () => {
  const loc = locateTiebaMcp({ home: '/definitely/not/here' })
  assert.equal(loc.found, false)
})

console.log('\n=== 模块介绍（要给 UI 与文档用）===')

await t('MODULE_INFO 有标题、一句话、做什么/不做什么', () => {
  assert.ok(MODULE_INFO.title)
  assert.ok(MODULE_INFO.oneLine)
  assert.ok(Array.isArray(MODULE_INFO.what) && MODULE_INFO.what.length)
  assert.ok(Array.isArray(MODULE_INFO.notWhat) && MODULE_INFO.notWhat.length)
})

await t('MODULE_INFO 明说「不改人设」', () => {
  assert.match(MODULE_INFO.notWhat.join(' '), /不改她的人设/)
})

await t('MODULE_INFO 说清了怎么接的', () => {
  assert.match(MODULE_INFO.how, /tieba_list|tieba_thread/)
})

// 清理临时目录
const tmp = mkdtempSync(join(tmpdir(), 'fqb-module-test-'))
try { writeFileSync(join(tmp, 'x.txt'), 'x') } catch { /* ignore */ }
try { rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }

console.log('\n' + '='.repeat(60))
console.log(`通过 ${passed} · 失败 ${failed}`)
if (failed) {
  for (const f of fails) console.log(`  - ${f.name}\n    ${f.err?.stack ?? f.err}`)
  process.exit(1)
}
