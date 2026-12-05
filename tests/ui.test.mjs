/**
 * ui-regression.mjs —— UI 回归测试
 *
 * 复现用户报的错：`cannot get property "connection" without inject`
 *
 * 根因：Cordis 的 ctx 是代理，没在 inject 里声明的服务**一访问就抛**。
 * 旧代码在 client.js 里写了 `ctx.connection.request(...)`，
 * 但 inject 只有 `['slots']` → 整个面板炸掉。
 *
 * 修法：改用同源 fetch（相对路径），不碰任何未声明的服务。
 *
 * 这里做两件事：
 *   1. **静态检查**：client.js 里不能再出现 `ctx.connection`
 *   2. **动态检查**：模拟浏览器 fetch 相对路径，确认每个路由都能拿到 JSON
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const clientPath = join(here, '..', 'client.js')

let passed = 0
let failed = 0
function t(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail ? '\n      ' + detail : ''}`) }
}

console.log('\n=== 静态检查 ===')

const src = readFileSync(clientPath, 'utf8')

t('client.js 语法正确', (() => {
  try { new Function('window', 'require', 'fetch', src); return true }
  catch (e) { return false }
})())

// 注释里提到 ctx.connection 不算「访问」——只看真正的代码调用。
// 判据：去掉所有 // 与 /* */ 注释后，还能不能看到 ctx.connection.
const codeOnly = src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')

t('不再访问 ctx.connection', !/ctx\.connection\s*[.[]/.test(codeOnly),
  '代码里还有 ctx.connection 的实际调用')

t('inject 只声明 slots（不碰未声明服务）',
  /inject:\s*\[\s*'slots'\s*\]/.test(src))

t('用 fetch 调后端', /fetch\s*\(/.test(src))

t('API 不再接收 ctx 参数', !/makeApi\s*\(\s*ctx/.test(src))

t('Panel 不再接收 ctx', !/function Panel\s*\(\s*\{\s*ctx/.test(src))

t('slots.register 第二个参数是组件本身', /ctx\.slots\.register\(\s*\{[^}]*\}\s*,\s*Panel\s*,/.test(src))

t('注册用 ctx.effect 包住', /ctx\.effect\(\s*\(\)\s*=>\s*ctx\.slots\.inject/.test(src))

console.log('\n=== 新控件（唤醒词 / 上文 / 出站图）===')

t('有唤醒词输入框', /唤醒词/.test(src))
t('唤醒词存进 config 的是数组（不是字符串）',
  /groups\.keywords/.test(src) && /\.split\(.+[,，、;；]/.test(src))
t('有「唤醒时带几条上文」', /唤醒时带几条上文/.test(src))
t('有出站图片开关', /发回她画的图/.test(src))
t('出站图有时间窗设置', /outboundImageWindowMs/.test(src))
t('有「读被引用的原文」开关', /读被引用的原文/.test(src))
// ⚠ 这里**不写死版本号**：UI 每改一次就要改测试，是负担也是噪音。
//   只断言「UI_VERSION 存在且是个像样的版本号」。
t('UI_VERSION 已升', /const UI_VERSION = '0\.\d+\.\d+'/.test(src))

console.log('\\n=== 语音识别的可见性（别让人在「能力扩展」里扑空）===')

t('能力扩展页有「语音识别转文字」这张卡', /语音识别转文字/.test(src))
t('说明了它不在放行表里', /不在上面那张表里/.test(src))
t('显示了当前走的识别器（宿主/API/命令）', /asr\.via === 'host'/.test(src))
t('显示了宿主的识别器列表与就绪状态', /asr\.providers/.test(src))
t('总览页有心跳计数（不混进「收到消息」）', /条心跳/.test(src))
t('总览页有「能力」卡显示语音转文字', /走宿主服务/.test(src))

console.log('\\n=== 贴吧素材模块的可见性（用户要能看见介绍与连接状态）===')

t('设置页有「模块 · 贴吧素材」这张卡', /模块 · 贴吧素材/.test(src))
t('有一句简介说清它干什么', /带出处、带原话/.test(src))
t('说清「不改她的人设」', /不改她的人设/.test(src))
t('有连接状态（已连上/没连上）', /已连上/.test(src) && /没连上/.test(src))
t('连接不上时给出原因', /dsh-tieba-dive/.test(src))
t('显示后台刷到了多少条', /后台刷到/.test(src))
t('有「开主动刷」开关', /开主动刷/.test(src))
t('有「一天刷几趟」', /一天刷几趟/.test(src))
t('有「每趟刷几个帖子」', /每趟刷几个帖子/.test(src))
t('有「带一句今天刷到了 N 条」开关', /今天刷到了 N 条/.test(src))
t('模板可编辑：递素材时的交代', /递素材时的交代/.test(src))
t('模板可编辑：后台刷完的便条', /后台刷完的便条/.test(src))
t('模板可编辑：她自己调工具时的交代', /她自己调工具时的交代/.test(src))
t('模板可编辑：每条原话怎么排', /每条原话怎么排/.test(src))
t('模板占位符有说明', /\{count\}/.test(src) && /\{source\}/.test(src))
t('UI 里的默认模板与后端一致（DEFAULT_TPL）', /const DEFAULT_TPL = \{/.test(src))

console.log('\n=== 动态检查（真起插件，按浏览器方式请求）===')

// ⚠ DSH 家目录**从环境推**，不写死绝对路径 —— 换机器 / 换用户跑测试都得能用。
const { homedir } = await import('node:os')
process.env.DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

const { loadConfig } = await import('../src/core/config.js')
const { config: cfg } = loadConfig()

// ⚠ 插件内部**每次从磁盘读配置**（改了立即生效），所以这里不能改内存里的 cfg —
//   那会让插件去听 17892，而那个端口已经被 DSH 里的实例占着（EADDRINUSE）。
//   正确做法：临时把磁盘配置改成测试端口，跑完还原。
const tmpPort = 17893
const cfgPath = cfg.file ?? join(homedir(), '.dsh', 'fish-qq-bridge-config.json')
const original = readFileSync(cfgPath, 'utf8')
const patched = JSON.parse(original)
patched.listenPort = tmpPort
patched.enabled = false // 测试期间不连 OneBot
writeFileSync(cfgPath, JSON.stringify(patched, null, 2), 'utf8')

// ⚠ 主体包在 try 里：中途抛异常（import 失败、fetch 失败没兜住）也必须还原配置。
//   之前还原那行在文件末尾，一次异常就让用户的插件永远停在 enabled=false。
try {

  const mod = await import('../src/index.js')
  const ctx = { get: () => undefined, effect: () => {}, logger: { info() {}, warn() {}, error() {} } }
  mod.apply(ctx)
  await new Promise((r) => setTimeout(r, 2500))

  const BASE = `http://127.0.0.1:${tmpPort}/dsh-fish-qq`

  const ROUTES = [
    ['GET', '/health'],
    ['GET', '/state'],
    ['GET', '/selfcheck'],
    ['GET', '/config'],
    ['GET', '/extensions'],
  ]

  for (const [method, path] of ROUTES) {
    try {
      const r = await fetch(BASE + path, {
        method,
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
      })
      const text = await r.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* 非 JSON */ }
      t(`${method} ${path} 返回 JSON`, r.ok && json !== null && typeof json === 'object',
        `status=${r.status} body=${text.slice(0, 120)}`)
    } catch (e) {
      t(`${method} ${path} 可达`, false, e?.message ?? e)
    }
  }

  // ===== /state 里的模块信息（UI 那张卡的数据源）=====

  try {
    const r = await fetch(BASE + '/state', { headers: { 'content-type': 'application/json' }, cache: 'no-store' })
    const st = JSON.parse(await r.text())
    const tb = st?.modules?.['tieba-materials']

    t('/state 里有 modules 段', Boolean(st?.modules), 'modules=' + JSON.stringify(st?.modules))
    t('modules 里有 tieba-materials', Boolean(tb), 'modules=' + JSON.stringify(Object.keys(st?.modules ?? {})))
    t('模块有标题与一句话介绍', Boolean(tb?.title && tb?.oneLine), `${tb?.title} / ${tb?.oneLine}`)
    t('模块说清「做什么」与「不做什么」',
      Array.isArray(tb?.what) && tb.what.length > 0 && Array.isArray(tb?.notWhat) && tb.notWhat.length > 0)
    t('模块带连接诊断（available/reason）',
      typeof tb?.diag?.available === 'boolean' && 'reason' in (tb?.diag ?? {}),
      'diag=' + JSON.stringify(tb?.diag))
    t('诊断里有 MCP 路径（能看出接的是哪个）', Boolean(tb?.diag?.mcpPath), 'mcpPath=' + tb?.diag?.mcpPath)
    t('模块带模板（UI 要显示当前生效的文案）',
      typeof tb?.templates?.intro === 'string' && typeof tb?.templates?.digest === 'string',
      'templates=' + JSON.stringify(Object.keys(tb?.templates ?? {})))
    t('模块带主动刷的参数（UI 要能改）',
      'autoBrowse' in (tb ?? {}) && 'browsePerDay' in (tb ?? {}) && 'browsePerRound' in (tb ?? {}),
      JSON.stringify({ autoBrowse: tb?.autoBrowse, browsePerDay: tb?.browsePerDay, browsePerRound: tb?.browsePerRound }))
    t('模块带来源显示名（递给她时怎么称呼）', typeof tb?.sourceLabel === 'string', 'sourceLabel=' + tb?.sourceLabel)
  } catch (e) {
    t('/state 能读出模块信息', false, e?.message ?? e)
  }

  // ===== /extensions 里有「自己翻贴吧」=====

  try {
    const r = await fetch(BASE + '/extensions', { headers: { 'content-type': 'application/json' }, cache: 'no-store' })
    const ex = JSON.parse(await r.text())
    const tieba = (ex?.extensions ?? []).find((x) => x.id === 'tieba')
    t('扩展列表里有「自己翻贴吧」', Boolean(tieba), 'ids=' + JSON.stringify((ex?.extensions ?? []).map((x) => x.id)))
    t('它的工具名是 tieba_look', (tieba?.tools ?? []).includes('tieba_look'), 'tools=' + JSON.stringify(tieba?.tools))
    t('它标了是本插件自己提供的（探测走另一条路）', tieba?.selfProvided === true)
    t('宿主名册里认得这个工具名（registered 不为空或 sure=false）',
      (tieba?.registered ?? []).includes('tieba_look') || ex?.knownTools?.sure === false,
      'registered=' + JSON.stringify(tieba?.registered) + ' unregistered=' + JSON.stringify(tieba?.unregistered))
  } catch (e) {
    t('/extensions 能读出扩展列表', false, e?.message ?? e)
  }

  // 浏览器 Origin 必须被挡
  try {
    const r = await fetch(BASE + '/state', { headers: { origin: 'http://evil.example' } })
    t('浏览器 Origin 被挡（403）', r.status === 403, `status=${r.status}`)
  } catch (e) {
    t('浏览器 Origin 被挡（403）', false, e?.message ?? e)
  }

  console.log('\\n=== 一键连接（UI + 后端）===')

  t('UI 里有「一键连接」卡片', /一键连接/.test(src))
  t('UI 里有连接按钮', /runConnect/.test(src))
  t('UI 显示每一步的成败', /connectSteps/.test(src))
  t('UI 显示补救说明', /s\.fix/.test(src))
  t('UI 显示改了什么', /connectResult\?\.changed/.test(src))
  t('UI 说明了只改自己的东西', /只改/.test(src))
  t('UI 说明了不替你装插件', /不替你装插件/.test(src))

  // 动态：/connect 路由
  try {
    const r = await fetch(BASE + '/connect', { headers: { 'content-type': 'application/json' }, cache: 'no-store' })
    const j = JSON.parse(await r.text())
    t('/connect 能读出检查清单', Array.isArray(j?.steps) && j.steps.length > 0,
      'steps=' + JSON.stringify(j?.steps?.map((s) => s.id)))
    t('每一步都有形状', (j?.steps ?? []).every((s) => s.id && typeof s.ok === 'boolean' && typeof s.detail === 'string'))
    t('报出消息通道归谁', Boolean(j?.channel), 'channel=' + JSON.stringify(j?.channel))
  } catch (e) {
    t('/connect 能读出检查清单', false, e?.message ?? e)
  }

  // 动态：/state 里带 connect 段
  try {
    const r = await fetch(BASE + '/state', { headers: { 'content-type': 'application/json' }, cache: 'no-store' })
    const j = JSON.parse(await r.text())
    t('/state 带 connect 段', Boolean(j?.connect), 'connect=' + JSON.stringify(j?.connect?.steps?.map((s) => s.id)))
  } catch (e) {
    t('/state 带 connect 段', false, e?.message ?? e)
  }

  console.log('\n' + '='.repeat(60))
  console.log(`通过 ${passed} · 失败 ${failed}`)

  // 还原配置（测试改了磁盘上的 listenPort / enabled）
} finally {
  // 还原配置（测试改了磁盘上的 listenPort / enabled）
  writeFileSync(cfgPath, original, 'utf8')
  process.exit(failed ? 1 : 0)
}
