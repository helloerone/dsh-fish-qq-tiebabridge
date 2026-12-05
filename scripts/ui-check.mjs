/**
 * ui-check.mjs —— 模拟 Web 界面的调用方式，验证 UI 走的那条路能通
 *
 * UI 现在用同源 fetch（相对路径）。这里模拟：
 *   1. 插件起来
 *   2. 像浏览器那样 fetch 相对路径的 /dsh-fish-qq/xxx
 *   3. 确认每个 UI 用到的路由都有响应
 *
 * 顺便验证：UI 报的「读不到状态」不会再出现——
 * 那个错是 ctx.connection 没 inject 导致的，现在代码里已经没有它了。
 */

process.env.DSH_HOME = process.env.DSH_HOME || '<DSH 家目录>'

const mod = await import('../src/index.js')
const { loadConfig } = await import('../src/core/config.js')

const { config: cfg } = loadConfig()
const PORT = cfg.listenPort
const BASE = `http://127.0.0.1:${PORT}/dsh-fish-qq`

console.log('=== 启动插件 ===\n')
const ctx = { get: () => undefined, effect: () => {}, logger: { info() {}, warn() {}, error() {} } }
mod.apply(ctx)
await new Promise((r) => setTimeout(r, 3000))

console.log(`管理口：${BASE}\n`)

const ROUTES = [
  ['GET', '/health', null],
  ['GET', '/state', null],
  ['GET', '/selfcheck', null],
  ['GET', '/config', null],
  ['GET', '/extensions', null],
]

let bad = 0
console.log('=== UI 会调到的路由 ===')
for (const [method, path, body] of ROUTES) {
  try {
    const r = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON */ }
    const okShape = json && typeof json === 'object'
    console.log(`  ${r.status} ${method} ${path}  ${okShape ? '✓ JSON' : '✗ 非 JSON: ' + text.slice(0, 80)}`)
    if (!r.ok || !okShape) bad++
  } catch (err) {
    console.log(`  ✗ ${method} ${path}  ${err?.message ?? err}`)
    bad++
  }
}

// 浏览器 Origin 头必须被挡
console.log('\n=== 浏览器闸 ===')
try {
  const r = await fetch(BASE + '/state', { headers: { origin: 'http://evil.example' } })
  console.log(`  ${r.status} ${r.status === 403 ? '✓ 已挡' : '✗ 没挡住'}`)
  if (r.status !== 403) bad++
} catch (err) {
  console.log('  ✗', err?.message ?? err)
  bad++
}

console.log(`\n${bad ? `✗ ${bad} 项有问题` : '✓ 全部正常'}`)
process.exit(bad ? 1 : 0)
