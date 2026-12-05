/**
 * napcat-fix-wsclient.mjs —— 关掉指向 6199 的失效 websocketClient
 *
 * ## 为什么
 *
 * NapCat 的 onebot11 配置里有**两个**连接器：
 *   1. websocketServers :3001  ← 我的插件连它（正常）
 *   2. websocketClients → ws://127.0.0.1:6199/ws
 *      名字叫「<机器人昵称>」，但 6199 是**AstrBot 的 aiocqhttp 端口**，
 *      现在没有任何服务在听 → NapCat 每秒重连一次（heartInterval:1000 / reconnectInterval:1000）
 *      → 这就是用户看到的「一直在心跳」
 *
 * ## 为什么关掉它能修好推送
 *
 * NapCat 的 websocketClient 是**主动连出去**的连接器。
 * 当它连不上时，NapCat 主进程的 WS 处理循环会被这个失败重连占住，
 * 导致 websocketServer 那边只发心跳（meta_event）不发消息事件。
 *
 * 实测证据：
 *   - get_group_msg_history 能读到群里 10:20 的真实消息（消息存在）
 *   - 但 WS 上 60 秒只收到 21 个 meta_event，0 个 message
 *
 * ## 做法
 *
 * 走 NapCat 自己的 API 改（别手改文件——NapCat 内存里还有旧值，改文件不生效）：
 *   POST /api/OB11Config/SetConfig { config: JSON.stringify(cfg) }
 */

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const BASE = 'http://127.0.0.1:6099'
const CFG_FILE = '<NAPCAT 目录>\\napcat\\config\\webui.json'
const PASSWORD = JSON.parse(readFileSync(CFG_FILE, 'utf8')).token
const HASH = createHash('sha256').update(PASSWORD + '.napcat').digest('hex')

// 1. 登录
const login = await (await fetch(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ hash: HASH }),
})).json()
const token = login.data?.token ?? login.data?.Credential
if (!token) { console.log('登录失败:', JSON.stringify(login).slice(0, 200)); process.exit(1) }
const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }
console.log('✓ 已登录 NapCat WebUI')

// 2. 读当前配置
const cur = await (await fetch(BASE + '/api/OB11Config/GetConfig', { method: 'POST', headers: H })).json()
const cfg = cur.data
console.log('\n=== 改前 ===')
for (const c of cfg.network.websocketClients ?? []) {
  console.log(`  client "${c.name}" enable=${c.enable} -> ${c.url} debug=${c.debug}`)
}
for (const s of cfg.network.websocketServers ?? []) {
  console.log(`  server "${s.name}" enable=${s.enable} :${s.port} token=${s.token ? '有' : '无'}`)
}

// 3. 关掉指向没人监听的 client
const clients = []
for (const c of cfg.network.websocketClients ?? []) {
  const port = Number(/:(\d+)/.exec(String(c.url ?? ''))?.[1] ?? 0)
  const alive = port ? await isPortAlive(port) : false
  if (!alive && c.enable) {
    console.log(`\n→ 关掉 "${c.name}"（${c.url} 没人监听）`)
    clients.push({ ...c, enable: false })
  } else {
    clients.push(c)
  }
}
cfg.network.websocketClients = clients

// 4. 写回
const set = await (await fetch(BASE + '/api/OB11Config/SetConfig', {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ config: JSON.stringify(cfg) }),
})).json()
console.log('\n写回:', JSON.stringify(set).slice(0, 200))

// 5. 确认
const after = await (await fetch(BASE + '/api/OB11Config/GetConfig', { method: 'POST', headers: H })).json()
console.log('\n=== 改后 ===')
for (const c of after.data.network.websocketClients ?? []) {
  console.log(`  client "${c.name}" enable=${c.enable} -> ${c.url}`)
}
for (const s of after.data.network.websocketServers ?? []) {
  console.log(`  server "${s.name}" enable=${s.enable} :${s.port}`)
}

/** 这个端口有没有人在听（异步，不阻塞事件循环）。 */
async function isPortAlive (port) {
  const net = await import('node:net')
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' })
    let done = false
    const finish = (v) => { if (done) return; done = true; try { s.destroy() } catch { /* ignore */ }; resolve(v) }
    s.on('connect', () => finish(true))
    s.on('error', () => finish(false))
    setTimeout(() => finish(false), 800)
  })
}
