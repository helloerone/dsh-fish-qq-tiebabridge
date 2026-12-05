/**
 * fishallow.js —— 在**插件进程内**对接 fish 的工具白名单
 *
 * ## 为什么不能直接改 config.json
 *
 * fish 的白名单有两道通道，只有走对的那道才生效：
 *
 * 1. `POST /dsh-fish/config`（fish 自己的观测台路由）
 *    → 存盘 + 立刻调 `refreshToolRestrict()` **当场换刀**
 *    → 但这条路由被宿主的浏览器 cookie 鉴权护着（`conn.requestRejection()`），
 *      外部进程一律 **401**。插件自建的管理口也不带这个 cookie。
 *
 * 2. 手改磁盘上的 `config.json`
 *    → 存下了，但 fish **没有 watcher**，收窄的刀不会换
 *      （fish AGENTS.md §7.4 原话：「手改 config.json 没有 watcher，仍要重启或再存一次才换」）
 *
 * 所以本模块走第 3 条路：**进程内直接调用 fish 导出的 `refreshToolRestrict()`**。
 *
 * ## 为什么进程内调用是可靠的
 *
 * 本插件与 fish 装在**同一个宿主进程**里（都是 profile 的 bundles 成员），
 * ESM 模块缓存按 URL 索引 —— 同一份 `restrict.js` 在宿主里只有**一个**模块实例。
 * 所以插件 import 到的 `refreshToolRestrict` 操作的就是 fish 自己那个 `liveReg`。
 *
 * ⚠ 前提：import 路径必须与 fish 自己用的**同一个 URL**（同一个绝对路径，
 *   同一套 query/hash），否则会开出第二个模块实例，改的是另一份状态。
 *   → 这里统一走 `resolveFishModule()`，路径从 fish 的 package.json 解析出来。
 *
 * ## 拿真实名册
 *
 * `knownToolNames(ctx)` 拿的是宿主 `tools.view()` 的 `restrictableNames ∪ visible`，
 * 也就是**此刻真注册了**的工具名。fish 的 `restrict()` 拿这个名字集合校验，
 * 名字不认识会**静默剔除** —— 用户以为放行了，其实她永远用不到。
 * → 所以写进去之前必须先对一次名。
 */

import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

/** fish 的包名（唯一真源，别写第二份）。 */
const FISH_PKG = '@ssamurias/dsh-fish'

/**
 * 找 profile 目录。
 *
 * 优先用 DSH_HOME 下的 profiles/<profile>，但**不知道 profile 叫哪个**时，
 * 就退一步：直接在所有 profile 里找装了 fish 的那个。
 * @returns {string|null}
 */
export function findProfileDir(profileHint = '') {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const profilesRoot = join(dshHome, 'profiles')
  const candidates = []

  if (profileHint) candidates.push(join(profilesRoot, profileHint))
  // 常见的两个名字先试
  candidates.push(join(profilesRoot, 'desktop'))
  candidates.push(join(profilesRoot, 'default'))

  if (existsSync(profilesRoot)) {
    try {
      for (const name of readdirSync(profilesRoot)) {
        candidates.push(join(profilesRoot, name))
      }
    } catch { /* 读不了就算了 */ }
  }

  for (const dir of candidates) {
    const pkgDir = join(dir, 'node_modules', ...FISH_PKG.split('/'))
    if (existsSync(join(pkgDir, 'package.json'))) return dir
  }
  return null
}

/**
 * 解析 fish 的 restrict.js 的**绝对路径**。
 *
 * ⚠ 必须是绝对路径 + 同一个 URL 形式，否则会开出第二个模块实例。
 * @returns {string|null}
 */
export function resolveFishModule(profileHint = '') {
  const profileDir = findProfileDir(profileHint)
  if (!profileDir) return null
  const libDir = join(profileDir, 'node_modules', ...FISH_PKG.split('/'), 'lib')
  const p = join(libDir, 'restrict.js')
  return existsSync(p) ? p : null
}

/**
 * fish 的根目录（配置与数据所在）。
 * fish 的 store.js 用 `DSH_FISH_HOME || readLocationSync() || defaultRoot()`。
 */
export function resolveFishRoot() {
  if (process.env.DSH_FISH_HOME) return process.env.DSH_FISH_HOME
  // 默认就是 ~/.dsh-fish（与 fish 自己的 defaultRoot 一致）
  return join(homedir(), '.dsh-fish')
}

/**
 * import fish 的 restrict 模块（带缓存 —— 同一个 URL 只 import 一次）。
 *
 * @returns {Promise<object|null>}
 */
let modulePromise = null
export async function loadFishRestrict(profileHint = '') {
  if (modulePromise) return modulePromise
  modulePromise = (async () => {
    const modPath = resolveFishModule(profileHint)
    if (!modPath) return null
    try {
      return await import(pathToFileURL(modPath).href)
    } catch {
      return null
    }
  })()
  return modulePromise
}

/**
 * 拿宿主此刻真实存在的工具名册。
 *
 * @param {any} ctx  插件的 cordis 上下文（用来取 tools 服务）
 * @returns {{ names: string[]|null, source: string }}
 *   names 为 null = **拿不到名册**（不是「工具不存在」）
 */
export async function readKnownTools(ctx, profileHint = '') {
  const restrict = await loadFishRestrict(profileHint)
  if (restrict?.knownToolNames) {
    const names = restrict.knownToolNames(ctx)
    if (Array.isArray(names) && names.length) {
      return { names: names.map(String), source: 'fish.knownToolNames' }
    }
  }

  // 兜底：直接问宿主的 tools 服务。
  // `view()` 不带参数 = 全局视角，restrictableNames 就是 restrict() 认的那批名字。
  try {
    const tools = ctx?.get?.('tools')
    if (tools && typeof tools.view === 'function') {
      const view = tools.view()
      const pool = []
      for (const n of view?.restrictableNames ?? []) pool.push(String(n))
      for (const n of view?.visible?.keys?.() ?? []) pool.push(String(n))
      const uniq = [...new Set(pool)]
      if (uniq.length) return { names: uniq, source: 'host.tools.view' }
    }
  } catch { /* ctx 里没有 tools 服务 */ }

  return { names: null, source: 'unknown' }
}

/**
 * 读 fish 当前的 config.tools.allow（磁盘上那份）。
 * @returns {string[]}
 */
export function readFishAllow(root = resolveFishRoot()) {
  try {
    const p = join(root, 'config.json')
    const j = JSON.parse(readFileSync(p, 'utf8'))
    return Array.isArray(j?.tools?.allow) ? j.tools.allow.map(String) : []
  } catch {
    return []
  }
}

/**
 * 把工具名写进 fish 的 config.json（原子写）。
 *
 * ⚠ 只写盘**不等于生效** —— fish 没有 watcher。写完还要调 `refreshToolRestrict()`。
 *
 * @returns {{ ok: boolean, next: string[], added: string[], error?: string }}
 */
export function writeFishAllow(names, root = resolveFishRoot()) {
  const p = join(root, 'config.json')
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'))
    j.tools = j.tools ?? {}
    const cur = Array.isArray(j.tools.allow) ? j.tools.allow.map(String) : []
    const set = new Set(cur)
    const added = []
    for (const n of names.map(String)) {
      if (!set.has(n)) { set.add(n); added.push(n) }
    }
    const next = [...set]
    j.tools.allow = next
    // 原子写：先写临时文件再改名，避免写一半被读
    const tmp = p + '.tmp-fish-qq-bridge'
    writeFileSync(tmp, JSON.stringify(j, null, 2), 'utf8')
    renameSync(tmp, p)
    return { ok: true, next, added }
  } catch (e) {
    return { ok: false, next: [], added: [], error: String(e?.message ?? e) }
  }
}

/**
 * **当场**让 fish 换刀（重新按当前 allow 收窄）。
 *
 * @returns {{ ok: boolean, why?: string, applied?: number, deferred?: string[] }}
 */
export async function refreshFish(profileHint = '') {
  const restrict = await loadFishRestrict(profileHint)
  if (!restrict?.refreshToolRestrict) {
    return { ok: false, why: 'no-fish-module' }
  }
  try {
    const extra = readFishAllow()
    const r = restrict.refreshToolRestrict({ extra })
    return {
      ok: r?.ok === true,
      why: r?.why ?? '',
      applied: Array.isArray(r?.applied) ? r.applied.length : (r?.applied ?? 0),
      deferred: Array.isArray(r?.deferred) ? r.deferred : [],
    }
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e) }
  }
}

/**
 * 校验工具名是否真的在宿主注册。
 *
 * ⚠ 名字拼错的后果不是报错，是**静默剔除**：用户以为放行了，
 *   她那边这把刀根本点不着这个名字。宁可当场说「没这个工具」。
 *
 * @param {string[]} wanted
 * @param {string[]|null} known  null = 拿不到名册 → 不冒充结论
 * @returns {{ ok: string[], unknown: string[], sure: boolean }}
 */
export function checkNames(wanted, known) {
  const names = (Array.isArray(wanted) ? wanted : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  if (!Array.isArray(known) || !known.length) {
    return { ok: names, unknown: [], sure: false }
  }
  const set = new Set(known.map(String))
  return {
    ok: names.filter((n) => set.has(n)),
    unknown: names.filter((n) => !set.has(n)),
    sure: true,
  }
}
