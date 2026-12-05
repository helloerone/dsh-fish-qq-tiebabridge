/**
 * outbound.js —— 出站图片：她画的图 → 发回 QQ
 *
 * ## 问题
 *
 * fish 的 `/say` **只回文本**（`herReply = said.map(s => s.text).join('\n\n')`），
 * 图片路径不随回复回来 —— 所以她画了图，群里看不到。
 *
 * ## 通路（桥侧兜底）
 *
 * 她调 `generate_image` 后，图片落在宿主侧：
 *   - 文件：`~/.dsh/cache/images/files/<id>.png`
 *   - 索引：`~/.dsh/cache/images/index.json`（每条含 id / file / prompt / sessionId / createdAt）
 *
 * 桥侧按「**本轮之后新产生的**、且**属于她这条会话**的」找图 → 发回群里。
 *
 * ## 她怎么说出图的路径（真机实测两种都有）
 *
 * ① markdown：`![图](C:/Users/.../x.png)`
 * ② **裸路径**：`文件路径：C:\Users\...\x.png` —— 她更常这样，
 *    因为她不知道 QQ 那边要什么语法，只会把路径原样说出来。
 * → 两种都要认。
 *
 * ## ⚠ 时间窗是硬约束
 *
 * 只认 `createdAt` 在 `[本轮开始, 现在]` 里的图。
 * 超过窗口的旧图**不重发** —— 免得她随口一提「上次那张图」，
 * 桥侧把半小时前的图又发一遍。
 *
 * ## 她没真留下文件怎么办
 *
 * 若她只是说了「画好了」而没调生图工具（没产生新文件），
 * 桥侧**发不出图**，也不自作主张重画 ——
 * 用户明确要求：**「再发一次由 AI 自主决定」**，桥侧不替她决定。
 *
 * @typedef {Object} OutboundImage
 * @property {string} path      本地绝对路径
 * @property {string} id
 * @property {string} prompt    生成时用的提示词
 * @property {number} createdAt 毫秒
 */

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

/** 生图插件的落盘位置。 */
export function imageCacheDir() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'cache', 'images')
}

/**
 * 读生图索引。
 *
 * @returns {Array<{id:string,file:string,prompt:string,sessionId:string,createdAt:number,mediaType:string}>}
 */
export function readImageIndex() {
  const p = join(imageCacheDir(), 'index.json')
  try {
    const raw = readFileSync(p, 'utf8')
    const j = JSON.parse(raw)
    const list = Array.isArray(j) ? j : (Array.isArray(j?.items) ? j.items : [])
    return list
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({
        id: String(x.id ?? ''),
        file: String(x.file ?? ''),
        prompt: String(x.prompt ?? ''),
        sessionId: String(x.sessionId ?? ''),
        mediaType: String(x.mediaType ?? ''),
        createdAt: Number(x.createdAt) || 0,
      }))
      .filter((x) => x.file && x.createdAt)
  } catch {
    return []
  }
}

/**
 * 找出「本轮新产生的、属于这条会话的」图片。
 *
 * @param {object} opts
 * @param {number} opts.since      只认 createdAt >= since 的
 * @param {string} [opts.sessionId] 只认这条会话的（空 = 不限）
 * @param {number} [opts.limit]    最多几张
 * @param {number} [opts.now]
 * @returns {OutboundImage[]}
 */
export function findNewImages(opts = {}) {
  const now = Number(opts.now) || Date.now()
  const since = Number(opts.since) || 0
  const limit = Math.max(0, Math.round(Number(opts.limit ?? 1) || 0))
  if (!limit) return []
  const sessionId = String(opts.sessionId ?? '').trim()

  const hits = readImageIndex()
    .filter((x) => (since ? x.createdAt >= since : true))
    .filter((x) => (sessionId ? x.sessionId === sessionId : true))
    .filter((x) => existsSync(x.file))
    .sort((a, b) => a.createdAt - b.createdAt)

  return hits.slice(0, limit)
}

/**
 * 从她的正文里抠出图片路径。
 *
 * ⚠ 只认**存在的本地文件**，且限在生图缓存目录或她的家目录内 ——
 * 她正文里的路径是模型生成的，不能让它变成任意读文件的口子。
 *
 * @param {string} text   她的话
 * @param {{ allowDirs?: string[] }} [opts]
 * @returns {string[]} 图片路径（可能为空）
 */
export function extractImagePaths(text, opts = {}) {
  const s = String(text ?? '')
  const out = []
  const seen = new Set()

  const inAllowed = (norm) => (opts.allowDirs ?? []).some((d) => {
    const nd = String(d).replace(/\//g, '\\').replace(/\\+$/, '')
    return nd ? norm.toLowerCase().startsWith(nd.toLowerCase() + '\\') : false
  })

  /** 校验一个候选路径：绝对、在允许目录、文件存在。 */
  const accept = (raw) => {
    let p = String(raw ?? '').trim().replace(/^file:\/\//i, '').replace(/[),.。；;]+$/, '')
    if (!p) return
    // markdown 里反斜杠可能被写成两个
    p = p.replace(/\\\\/g, '\\')
    if (!/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('/')) return
    const norm = p.replace(/\//g, '\\')
    if (!inAllowed(norm)) return
    if (!existsSync(norm)) return
    if (seen.has(norm.toLowerCase())) return
    seen.add(norm.toLowerCase())
    out.push(norm)
  }

  // ① markdown 图片：![图](C:/.../x.png)
  const md = /!\[[^\]]*\]\(([^)\s]+)\)/g
  let m
  while ((m = md.exec(s)) !== null) accept(m[1])

  // ② 裸路径 —— 她更常这样说话（只把路径原样说出来，不知道 QQ 要什么语法）
  const bare = /(?:[A-Za-z]:[\\/][^\s，。；、"'<>|]+)|(?:\/(?:[\w.-]+\/)+[\w.-]+\.(?:png|jpe?g|webp|gif))/g
  while ((m = bare.exec(s)) !== null) accept(m[0])

  return out
}

/**
 * 允许她正文里出现哪些目录的图片路径。
 *
 * @returns {string[]}
 */
export function allowedImageDirs() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const fishHome = process.env.DSH_FISH_HOME || join(homedir(), '.dsh-fish')
  return [join(home, 'cache', 'images'), join(fishHome, 'home'), join(fishHome, 'works')]
}

/**
 * 构造 OneBot 的图片消息段。
 *
 * OneBot v11 的图片段：
 *   { type: 'image', data: { file: '<本地绝对路径>' } }
 * NapCat 认本地路径（会自己上传）。
 *
 * @param {string} path
 * @returns {{type:string,data:{file:string}}}
 */
export function imageSegment(path) {
  return { type: 'image', data: { file: String(path) } }
}
