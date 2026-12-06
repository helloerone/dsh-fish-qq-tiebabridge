/**
 * contract.test.mjs —— 用 node:test 写的素材契约测试
 *
 * ## 为什么单独有一份
 *
 * dsh-fish 的作者在 `docs/插件约定.md` §3 里有条硬性条款：
 *
 *   > **至少一条 `node:test`**，`npm test` 能跑通。不要求覆盖率，
 *   >   要求「你自己跑过」。
 *
 * 仓库里其余测试用的是自写的迷你 runner（`tests/run.mjs` 串起来跑），
 * 那样在作者眼里不算 `node:test`。这份用 Node 内置的 `node:test`，
 * 满足那条要求 —— 也顺带能用 `node --test` 直接跑。
 *
 * ## 测什么
 *
 * 素材契约的硬规矩（作者 `lib/contract.js` 定的）：
 *   - source / key 必填，缺一样整条不收
 *   - kind 只能是 fact / opinion / fiction，第三方只能声明这三种
 *   - facts 与 quotes 至少要有一个
 *   - 原话一个字都不改（只裁首尾空白）
 *   - quotes 不超 40 条、单条不超 500 字
 *
 * 跑法：`node --test tests/contract.test.mjs`
 *      或 `npm test`（会一起跑）
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildMaterial, threadUrl, SOURCE_NAME, CONTRACT_VERSION,
} from '../src/modules/tieba-materials.js'
import {
  decodeBarName, normalizeMcpResult,
} from '../src/modules/tieba-materials.js'
import { renderMaterial } from '../src/modules/tieba-materials.js'
import { TOOL_NAME } from '../src/modules/tieba-tool.js'

// ---------------------------------------------------------------- 形状

test('素材带 source 与 key（缺一样整条不收）', () => {
  const m = buildMaterial({
    tid: '11191100124',
    title: '标题',
    hotFloors: [{ floor: 1, text: '一句话', likes: 10 }],
  })
  assert.equal(m.source, SOURCE_NAME)
  assert.ok(m.key, 'key 必填')
  assert.equal(m.key, threadUrl('11191100124'))
})

test('dshFishMaterial 版本号与 fish 的契约一致', () => {
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: 'abc' }] })
  assert.equal(m.dshFishMaterial, CONTRACT_VERSION)
})

test('kind 是 opinion（贴吧是别人的话，不是可核对的事实）', () => {
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: 'abc' }] })
  assert.equal(m.kind, 'opinion')
  assert.ok(['fact', 'opinion', 'fiction'].includes(m.kind), 'kind 只能是这三种')
})

test('facts 与 quotes 至少要有一个（都没有算空素材）', () => {
  assert.equal(buildMaterial({ tid: '1', hotFloors: [] }), null)
})

test('没有 tid 的帖子不收（key 造不出来）', () => {
  assert.equal(buildMaterial({ hotFloors: [{ text: 'abc' }] }), null)
})

// ---------------------------------------------------------------- 原话

test('原话一个字都不改（只裁首尾空白）', () => {
  const raw = '  说难听点，在b，贴有些时候鱼一出现的，养鱼佬就不是跟话题聊天  '
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: raw, likes: 3 }] })
  assert.equal(m.quotes[0].text, raw.trim(), '中间的空格、标点都不能动')
})

test('原话里的换行也保留（贴吧楼层常带换行）', () => {
  const raw = '第一行\n第二行'
  const m = buildMaterial({ tid: '1', hotFloors: [{ text: raw }] })
  assert.equal(m.quotes[0].text, raw)
})

test('每条原话都带出处链接（可核对）', () => {
  const m = buildMaterial({ tid: '999', hotFloors: [{ text: '一句话' }] })
  assert.equal(m.quotes[0].url, threadUrl('999'))
})

test('原话超 500 字不收（契约上限）', () => {
  const long = '啊'.repeat(600)
  assert.equal(buildMaterial({ tid: '1', hotFloors: [{ text: long }] }), null)
})

test('重复的原话会去重', () => {
  const m = buildMaterial({
    tid: '1',
    hotFloors: [{ text: '同一句' }, { text: '同一句' }, { text: '另一句' }],
  })
  assert.equal(m.quotes.length, 2)
})

// ---------------------------------------------------------------- 渲染

test('渲染出来的文字说清楚这是外面来的（不是她说的）', () => {
  const m = buildMaterial({ tid: '1', title: '标题', hotFloors: [{ text: '原话在此' }] })
  const out = renderMaterial(m)
  // 默认模板里的 {source} 填的是素材的 source 名（'tieba'）；
  // 「贴吧」那个中文称呼是配置里的 sourceLabel，由 renderWithTemplates 负责。
  assert.ok(out.includes(SOURCE_NAME), `要写出来源，实际：${out.slice(0, 60)}`)
  assert.ok(out.includes('不是你'), '要说明这不是对方说的')
  assert.ok(out.includes('原话在此'), '要有原话')
  assert.ok(out.includes(threadUrl('1')), '要给出处链接')
})

// ---------------------------------------------------------------- 吧名解码

test('URL 编码的吧名解回真名（上游没修时的兜底）', () => {
  assert.equal(decodeBarName('%E5%AD%99%E7%AC%91%E5%B7%9D'), '孙笑川')
})

test('已经解码过的吧名原样返回', () => {
  assert.equal(decodeBarName('孙笑川'), '孙笑川')
})

test('编码坏了要保留原样（不能让一个坏字段毁掉整条）', () => {
  assert.equal(decodeBarName('%zz'), '%zz')
})

test('MCP 返回的列表与单帖都要解码吧名', () => {
  const list = { threads: [{ id: 1, kw: '%E5%AD%99%E7%AC%91%E5%B7%9D' }] }
  normalizeMcpResult(list, 'tieba_list')
  assert.equal(list.threads[0].kw, '孙笑川')

  const one = { tid: '1', kw: '%E5%AD%99%E7%AC%91%E5%B7%9D' }
  normalizeMcpResult(one, 'tieba_thread')
  assert.equal(one.kw, '孙笑川')
})

// ---------------------------------------------------------------- 工具名

test('工具名是 tieba_look（改了白名单就对不上）', () => {
  assert.equal(TOOL_NAME, 'tieba_look')
})
