/**
 * log.js —— 日志
 *
 * 为什么要自己写而不是用 ctx.logger：
 *   桥出问题的时候，用户看的往往是插件目录外的日志文件，不是 DSH 的会话日志。
 *   dsh-fish 自己就这么干（logs/dsh-fish.log），保持一致，用户只需要看一个地方。
 *
 * 分级：error / warn / info / debug
 *   默认输出 info 及以上；debug 要显式开。
 * 滚动：超过 maxBytes 改名成 .1、.2…，保留 keep 份。
 */

import { appendFileSync, mkdirSync, statSync, renameSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 }

/**
 * @param {{ file?: string, level?: string, maxBytes?: number, keep?: number, sink?: (line: string) => void }} [opts]
 */
export function createLogger(opts = {}) {
  const file = opts.file || ''
  const level = LEVELS[opts.level] ?? LEVELS.info
  const maxBytes = Number(opts.maxBytes) || 2 * 1024 * 1024
  const keep = Number(opts.keep) || 2
  /** 最近若干行，给 /state 与设置页看。 */
  const recent = []
  const RECENT_MAX = 200

  if (file) {
    try { mkdirSync(dirname(file), { recursive: true }) } catch { /* 建不了就算了 */ }
  }

  function rotate() {
    if (!file) return
    try {
      if (!existsSync(file)) return
      if (statSync(file).size < maxBytes) return
      // file -> file.1 -> file.2 ...，最旧的丢掉
      for (let i = keep; i >= 1; i--) {
        const from = i === 1 ? file : `${file}.${i - 1}`
        const to = `${file}.${i}`
        if (existsSync(from)) {
          try { renameSync(from, to) } catch { /* 挪不动就继续追加 */ }
        }
      }
    } catch { /* 滚动失败不能影响记日志 */ }
  }

  function stamp() {
    const d = new Date()
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }

  function write(lvl, parts) {
    if ((LEVELS[lvl] ?? 9) > level) return
    const text = parts.map((x) => (typeof x === 'string' ? x : safeJson(x))).join(' ')
    const line = `${stamp()} [${lvl}] ${text}`
    recent.push({ at: Date.now(), lvl, text })
    if (recent.length > RECENT_MAX) recent.shift()
    if (opts.sink) {
      try { opts.sink(line) } catch { /* ignore */ }
    }
    if (file) {
      try {
        rotate()
        appendFileSync(file, line + '\n', 'utf8')
      } catch { /* ignore */ }
    }
  }

  return {
    error: (...a) => write('error', a),
    warn: (...a) => write('warn', a),
    info: (...a) => write('info', a),
    debug: (...a) => write('debug', a),
    recent: () => recent.slice(),
    file,
  }
}

function safeJson(v) {
  try { return JSON.stringify(v) } catch { return String(v) }
}

/** 默认日志文件位置：放在插件数据目录里。 */
export function defaultLogPath(dataDir) {
  return join(dataDir, 'logs', 'fish-qq-bridge.log')
}
