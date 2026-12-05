/**
 * fix-fish-port.mjs —— 把 fish 的桥接投递口换到一个正常端口
 *
 * 为什么必须换：fish 现在开在 **1 号端口**。那是特权端口（Unix 标准端口），
 * 而且 Node 的 fetch / undici 对某些低端口有额外限制，实测 node fetch 连不上
 * （PowerShell 能连，Node 报 fetch failed）。
 *
 * 直接改 config.json 改不动运行中的端口——fish 只在「设置页保存」或启动时才重新绑定
 * （observe-config.js: beforePort !== nextPort 才调 syncBridgePort）。
 *
 * 所以这个脚本：
 *   1. 改 config.json 里的 bridge.port（下次启动生效）
 *   2. 明确告诉用户还需要做什么
 */

import { readFileSync, writeFileSync } from 'node:fs'

const FISH_CONFIG = '<fish 数据目录>\\config.json'
const NEW_PORT = 17890

const raw = JSON.parse(readFileSync(FISH_CONFIG, 'utf8'))
const oldPort = raw?.bridge?.port

raw.bridge = raw.bridge ?? {}
raw.bridge.port = NEW_PORT

writeFileSync(FISH_CONFIG, JSON.stringify(raw, null, 2), 'utf8')

console.log(`fish 桥接端口：${oldPort} → ${NEW_PORT}`)
console.log('')
console.log('⚠ 还需要一步才生效：')
console.log('   打开 DSH → 设置 → 大肥鱼 →「桥接投递口」→ 点一次「保存」')
console.log('   或者重启 DSH')
console.log('')
console.log('   （fish 只在设置页保存或启动时重新绑定端口，直接改文件改不动运行中的那个）')
