/**
 * napcat-webui.mjs —— 登录 NapCat WebUI 并查配置
 *
 * 登录方式（从前端源码 index-Bhl_Ql1g.js 反查出来的）：
 *   POST /api/auth/login  { hash: SHA256(password + ".napcat"), totpCode?: string }
 *   → { data: { token } }
 * 之后所有请求带 Authorization: Bearer <token>
 */

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const BASE = 'http://127.0.0.1:6099'
const cfg = JSON.parse(readFileSync('<NAPCAT 目录>\\napcat\\config\\webui.json', 'utf8'))
const PASSWORD = cfg.token
const HASH = createHash('sha256').update(PASSWORD + '.napcat').digest('hex')

console.log('=== 登录 ===')
const r = await fetch(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ hash: HASH }),
})
const j = await r.json()
console.log('  code:', j.code, j.message ?? '')
// token 在 data.Credential 里（不是 data.token）
const token = j.data?.token ?? j.data?.Credential
if (!token) {
  console.log('  完整响应:', JSON.stringify(j).slice(0, 300))
  process.exit(1)
}
console.log('  ✓ token:', String(token).slice(0, 12) + '…')

const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }

for (const [path, method] of [
  ['/api/OB11Config/GetConfig', 'POST'],
  ['/api/QQLogin/CheckLoginStatus', 'POST'],
  ['/api/bypass', 'GET'],
]) {
  try {
    const res = await fetch(BASE + path, { method, headers: H })
    const t = await res.text()
    console.log(`\n=== ${path} (${res.status}) ===`)
    console.log('  ' + t.slice(0, 900))
  } catch (err) {
    console.log(`\n=== ${path} === ERR`, err?.message ?? err)
  }
}
