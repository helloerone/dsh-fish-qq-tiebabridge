/**
 * final-check.mjs —— 全链路最终验收
 *
 * 1. 插件能起
 * 2. OneBot WS 连得上
 * 3. fish 桥接口连得上（1 号端口，用 http 模块）
 * 4. ASR 可用
 * 5. 能力扩展探测
 */

process.env.DSH_HOME = process.env.DSH_HOME || '<DSH 家目录>'

const mod = await import('../src/index.js')
const { loadConfig } = await import('../src/core/config.js')
const { fishWhoami } = await import('../src/fish/say.js')
const { probeAll } = await import('../src/core/extend.js')
const { transcribeWithSiliconFlow } = await import('../src/core/asr.js')

const { config: cfg } = loadConfig()

console.log('════════ 最终验收 ════════\n')

// 1. 配置
console.log('【配置】')
console.log('  开关    :', cfg.enabled ? '开' : '关')
console.log('  ownerQQ :', cfg.ownerQQ)
console.log('  selfQQ  :', cfg.selfQQ)
console.log('  群      :', cfg.groups.allow.join(', ') || '(空)')
console.log('  fish    :', `${cfg.fishHost}:${cfg.fishPort}`)
console.log('  OneBot  :', cfg.onebotWs)

// 2. fish
console.log('\n【fish 桥接口】')
const who = await fishWhoami({ host: cfg.fishHost, port: cfg.fishPort, timeoutMs: 5000 })
console.log(' ', who.ok ? '✓' : '✗', who.detail)

// 3. ASR
console.log('\n【语音识别】')
if (cfg.asr.apiKey) {
  // 生成 1 秒静音 WAV 测试连通性
  const { writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const tmp = join(process.env.TEMP || '/tmp', 'fqb-asr-test.wav')
  const sr = 16000
  const n = sr
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  writeFileSync(tmp, b)
  const r = await transcribeWithSiliconFlow(tmp, { apiKey: cfg.asr.apiKey, log: { warn: console.log } })
  console.log(' ', r.ok ? '✓ 接口通了' : '✗ ' + r.error, r.ok ? `（模型 ${cfg.asr.model}）` : '')
} else {
  console.log('  (未配 API Key)')
}

// 4. 扩展
console.log('\n【能力扩展】')
for (const e of probeAll()) {
  console.log(`  ${e.installed ? '✓' : '✗'} ${e.label}：${e.tools.length} 个工具（${e.plugin}）`)
}

// 5. 起插件
console.log('\n【启动插件】')
const ctx = {
  get: () => undefined,
  effect: () => {},
  logger: { info() {}, warn() {}, error() {} },
}
try {
  mod.apply(ctx)
  console.log('  ✓ apply() 没抛错')
} catch (e) {
  console.log('  ✗ apply 抛错:', e?.message ?? e)
}

await new Promise((r) => setTimeout(r, 3500))

// 6. 查管理口
console.log('\n【管理口】')
try {
  const port = cfg.listenPort
  const { requestJson } = await import('../src/core/httpclient.js')
  const h = await requestJson(`http://127.0.0.1:${port}/dsh-fish-qq/health`, { timeoutMs: 3000 })
  console.log(' ', h.ok ? `✓ health: ${h.text}` : `✗ ${h.error}`)
  const s = await requestJson(`http://127.0.0.1:${port}/dsh-fish-qq/state`, { timeoutMs: 3000 })
  if (s.json) {
    console.log('  OneBot 连接:', s.json.onebot?.connected ? '✓ 已连' : '✗ 未连')
    console.log('  收到事件:', s.json.stats?.received ?? 0)
  }
} catch (e) {
  console.log('  ✗', e?.message ?? e)
}

console.log('\n════════ 验收结束 ════════')
process.exit(0)
