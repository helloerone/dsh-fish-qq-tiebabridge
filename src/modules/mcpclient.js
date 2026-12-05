/**
 * mcpclient.js —— 最小 MCP stdio 客户端
 *
 * ## 为什么自己写
 *
 * 刷贴吧插件（`dsh-tieba-dive`）自带一个**零依赖、只读**的 MCP stdio server
 * （`mcp-server.mjs`）。桥要读贴吧内容，走它最干净：
 *
 *   - 不 import 插件内部模块 → 插件升级、改目录都不影响桥；
 *   - 不调宿主 `ctx.tools.execute()` → 那是给模型回合用的，要构造 ToolCallBlock；
 *   - server 只读 → 桥不可能顺手发回帖。
 *
 * ## 协议
 *
 * 逐行 JSON-RPC 2.0（server 用 readline 读 stdin，每行一个 JSON）：
 *
 *   → {"jsonrpc":"2.0","id":1,"method":"initialize","params":{...}}
 *   ← {"jsonrpc":"2.0","id":1,"result":{...}}
 *   → {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tieba_list","arguments":{...}}}
 *   ← {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{...}"}]}}
 *
 * server 把结果包在 `content[0].text` 里，是**字符串化的 JSON**，要再 parse 一次。
 *
 * @module modules/mcpclient
 */

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

/**
 * 一个 MCP stdio 客户端。
 *
 * 生命周期：spawn → initialize → notifications/initialized → 随便调 → dispose。
 * **懒启动**：第一次调用才拉起进程（省得插件没配时白起一个 node）。
 */
export class McpStdioClient {
  /**
   * @param {{ command: string, args?: string[], env?: Record<string,string>, cwd?: string,
   *           timeoutMs?: number, label?: string }} opts
   */
  constructor(opts) {
    this.command = String(opts?.command ?? '')
    this.args = Array.isArray(opts?.args) ? opts.args.map(String) : []
    this.env = opts?.env ?? {}
    this.cwd = opts?.cwd ?? ''
    this.timeoutMs = Number(opts?.timeoutMs ?? 30_000)
    this.label = String(opts?.label ?? this.command)

    /** @type {import('node:child_process').ChildProcess | null} */
    this.proc = null
    /** @type {import('node:readline').Interface | null} */
    this.rl = null
    /** id → { resolve, reject, timer } */
    this.pending = new Map()
    this.seq = 0
    this.ready = null
    this.stderr = ''
  }

  /** 起进程并完成 initialize。没起成功就抛。 */
  async start() {
    if (this.ready) return this.ready
    this.ready = this._start().catch((err) => {
      this.ready = null
      throw err
    })
    return this.ready
  }

  _start() {
    return new Promise((resolve, reject) => {
      let settled = false
      let child
      try {
        child = spawn(this.command, this.args, {
          cwd: this.cwd || undefined,
          env: { ...process.env, ...this.env },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      } catch (err) {
        reject(new Error(`起不来 ${this.label}：${err?.message ?? err}`))
        return
      }
      this.proc = child

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { child.kill() } catch { /* ignore */ }
        reject(new Error(`${this.label} 启动超时（${this.timeoutMs}ms）`))
      }, this.timeoutMs)

      child.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error(`起不来 ${this.label}：${err?.message ?? err}`))
      })

      child.stderr?.on('data', (c) => {
        this.stderr = (this.stderr + String(c)).slice(-2000)
      })

      this.rl = createInterface({ input: child.stdout })
      this.rl.on('line', (line) => {
        const text = line.trim()
        if (!text) return
        let msg = null
        try { msg = JSON.parse(text) } catch { return }
        if (msg && msg.id !== undefined && this.pending.has(String(msg.id))) {
          const p = this.pending.get(String(msg.id))
          this.pending.delete(String(msg.id))
          clearTimeout(p.timer)
          if (msg.error) p.reject(new Error(String(msg.error?.message ?? 'MCP 调用失败')))
          else p.resolve(msg.result)
        }
      })

      child.on('exit', (code) => {
        this.rl = null
        this.proc = null
        const err = new Error(`${this.label} 退出了（code=${code}）${this.stderr ? '：' + this.stderr.slice(-200) : ''}`)
        for (const [, p] of this.pending) {
          clearTimeout(p.timer)
          p.reject(err)
        }
        this.pending.clear()
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(err)
        }
      })

      // 先 initialize，再发 notifications/initialized
      this._send('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'dsh-fish-qq-tiebabridge', version: '1' },
      }).then(() => {
        this._notify('notifications/initialized', {})
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(true)
        }
      }).catch((err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
    })
  }

  _send(method, params) {
    return new Promise((resolve, reject) => {
      const id = String(++this.seq)
      const payload = { jsonrpc: '2.0', id, method, params }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${this.label} 的 ${method} 超时（${this.timeoutMs}ms）`))
      }, this.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.proc?.stdin?.write(JSON.stringify(payload) + '\n')
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err)
      }
    })
  }

  _notify(method, params) {
    try {
      this.proc?.stdin?.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    } catch { /* ignore */ }
  }

  /**
   * 调一个 MCP 工具，返回**已解析的对象**（server 把结果包在 content[0].text 里）。
   *
   * @param {string} name
   * @param {Record<string, any>} [args]
   * @param {(result: any, tool: string) => any} [transform] 结果转换器
   *   —— 用来在上游没修好之前，先在我们这边把数据收拾干净
   *   （例如把 URL 编码的吧名解码回真名）。转换器出错不影响结果本身。
   * @returns {Promise<any>}
   */
  async call(name, args = {}, transform) {
    await this.start()
    const r = await this._send('tools/call', { name, arguments: args })
    const text = r?.content?.find?.((c) => c?.type === 'text')?.text
    let out
    if (typeof text !== 'string') out = r
    else {
      try { out = JSON.parse(text) } catch { out = text }
    }
    if (typeof transform === 'function') {
      try { out = transform(out, name) } catch { /* 转换失败就按原样返回 */ }
    }
    return out
  }

  /** 工具清单。 */
  async listTools() {
    await this.start()
    const r = await this._send('tools/list', {})
    return Array.isArray(r?.tools) ? r.tools : []
  }

  /** 收工：杀进程。 */
  dispose() {
    try { this.rl?.close() } catch { /* ignore */ }
    this.rl = null
    try { this.proc?.kill() } catch { /* ignore */ }
    this.proc = null
    this.ready = null
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(new Error('客户端已关闭'))
    }
    this.pending.clear()
  }
}
