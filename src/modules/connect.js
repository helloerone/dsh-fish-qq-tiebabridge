/**
 * connect.js —— 「一键连接」
 *
 * ## 这是什么
 *
 * 装完插件之后，用户面对的是一堆散落的依赖：QQ 那头要有 OneBot 实现、
 * 她那头要装 fish、想让她看贴吧还得装刷贴吧插件并填 BDUSS、她要能自己翻
 * 就得把工具名放行……漏一样就「装上了但用不了」，而且报错往往只有一句
 * 「没有这一页」。
 *
 * 这个模块把「装上了但用不了」这件事变成**一条一条能点、能看懂、能补救**的清单。
 *
 * ## 为什么要有「让路」
 *
 * 作者自己发了官方 QQ 桥（`@mochi-fish/fish-bridge`）。它管的是
 * 「消息怎么送进来、她的话怎么发出去」；我们管的另一半是
 * 「让她能自己去看外部世界」。两边不冲突，但**同一个机器上跑两个 QQ 桥
 * 会抢端口、抢认人**。
 *
 * 所以：检测到官方桥，就**让路**——消息通道交给它，我们只保留素材那一半，
 * 并且在 UI 里明确说清楚「现在是谁在管消息通道」。不偷偷抢，也不装作没有。
 *
 * ## 每一步的形状
 *
 * 每一步都返回同一个形状，UI 不用为每种情况写一套：
 *
 * ```js
 * { id, label, ok, detail, fix, action }
 * ```
 *
 *   - `ok`     —— 这一步成没成
 *   - `detail` —— 一句话说明现状（给人看）
 *   - `fix`    —— 没成的话，怎么补（给人看，**不自动改别人的东西**）
 *   - `action` —— UI 上可以点的补救动作（可选）
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

import { locateTiebaMcp } from '../modules/tieba-materials.js'
import { TOOL_NAME } from '../modules/tieba-tool.js'
import {
  findProfileDir, resolveFishModule, resolveFishRoot,
  readFishAllow, writeFishAllow, refreshFish, readKnownTools, checkNames,
} from '../core/fishallow.js'

/** 作者的官方 QQ 桥（消息通道那一半）。 */
export const OFFICIAL_BRIDGE_PKG = '@mochi-fish/fish-bridge'
/** 社区里常见的另一个 QQ 桥，同样占消息通道。 */
export const COMMUNITY_BRIDGE_PKG = 'dsh-qq-link'

/**
 * 找一个已安装的包（按包名在 profile 的 node_modules 里找）。
 *
 * @param {string} pkgName
 * @param {string} profileDir
 * @returns {{ installed: boolean, path: string }}
 */
export function findInstalledPackage(pkgName, profileDir) {
  if (!profileDir) return { installed: false, path: '' }
  const p = join(profileDir, 'node_modules', ...pkgName.split('/'))
  const found = existsSync(join(p, 'package.json'))
  return { installed: found, path: found ? p : '' }
}

/**
 * 检测消息通道那一半有没有别人在管。
 *
 * @param {string} profileDir
 * @returns {{ owner: string, packages: {name:string, installed:boolean, path:string}[], note: string }}
 */
export function detectMessageChannelOwner(profileDir) {
  const candidates = [OFFICIAL_BRIDGE_PKG, COMMUNITY_BRIDGE_PKG]
  const packages = candidates.map((name) => ({ name, ...findInstalledPackage(name, profileDir) }))
  const hit = packages.find((p) => p.installed)
  if (!hit) {
    return {
      owner: 'none',
      packages,
      note: '没有别的 QQ 桥在管消息通道——这一半我们自己来。',
    }
  }
  const official = hit.name === OFFICIAL_BRIDGE_PKG
  return {
    owner: hit.name,
    packages,
    note: official
      ? `检测到作者的官方 QQ 桥（${OFFICIAL_BRIDGE_PKG}）——消息通道让它管，我们只做素材那一半。`
      : `检测到社区 QQ 桥（${hit.name}）——消息通道让它管，我们只做素材那一半。`,
  }
}

/**
 * 跑一遍完整的连接检查（只读，不改任何东西）。
 *
 * @param {{ ctx?: any, profileDir?: string, home?: string, getConfig?: () => any }} [opts]
 * @returns {Promise<{ steps: object[], ok: boolean }>}
 */
export async function inspectConnections(opts = {}) {
  const ctx = opts.ctx
  const profileDir = opts.profileDir ?? findProfileDir('') ?? ''
  const steps = []

  // ---- 1. fish 在不在 ----
  const fishLib = resolveFishModule('')
  const fishInstalled = Boolean(fishLib)
  steps.push({
    id: 'fish',
    label: '大肥鱼（@ssamurias/dsh-fish）',
    ok: fishInstalled,
    detail: fishInstalled ? `已找到：${fishLib}` : '没找到——她那条鱼还没装',
    fix: fishInstalled ? '' : '先装 @ssamurias/dsh-fish，并在它的设置里打开「桥接投递口」',
    action: fishInstalled ? '' : 'open-market:@ssamurias/dsh-fish',
  })

  // ---- 2. 消息通道归谁 ----
  const channel = detectMessageChannelOwner(profileDir)
  steps.push({
    id: 'channel',
    label: 'QQ 消息通道',
    ok: true,
    detail: channel.note,
    fix: '',
    action: '',
    yields: channel.owner !== 'none',
  })

  // ---- 3. 贴吧插件（MCP server）在不在 ----
  const tieba = locateTiebaMcp({ profileDir, home: opts.home })
  steps.push({
    id: 'tieba',
    label: '刷贴吧插件（dsh-tieba-dive）',
    ok: tieba.found,
    detail: tieba.found ? `已找到：${tieba.path}` : `没找到它的 MCP server（找过：${tieba.path}）`,
    fix: tieba.found ? '' : '装 dsh-tieba-dive（刷贴吧插件），并在它的设置里填 BDUSS',
    action: tieba.found ? '' : 'open-market:dsh-tieba-dive',
  })

  // ---- 4. 她的工具白名单里有没有 tieba_look ----
  const allow = readFishAllow()
  const allowed = allow.includes(TOOL_NAME)
  steps.push({
    id: 'allow',
    label: `工具放行（${TOOL_NAME}）`,
    ok: allowed,
    detail: allowed
      ? '已在白名单里'
      : `还没放行——她调不到这个工具，等于没有这只手（当前白名单 ${allow.length} 条）`,
    fix: allowed ? '' : '点「一键连接」会自动放行并当场换刀（不用重启她）',
    action: allowed ? '' : 'fix:allow',
  })

  // ---- 5. 这个工具名宿主真的认吗 ----
  const known = await readKnownTools(ctx)
  const names = checkNames([TOOL_NAME], known.names)
  steps.push({
    id: 'registered',
    label: '工具已注册',
    ok: names.ok.length > 0,
    detail: names.ok.length
      ? `宿主认得 ${TOOL_NAME}`
      : (names.sure
        ? `宿主名册里没有 ${TOOL_NAME}——工具没注册成功`
        : '拿不到宿主名册（不确定，不冒充结论）'),
    fix: names.ok.length ? '' : (names.sure ? '插件可能没加载成功，重启 DSH 再试' : ''),
    action: '',
    sure: names.sure,
  })

  // ---- 6. fish 的家目录在不在（认人/记忆的现场）----
  const fishRoot = resolveFishRoot()
  const fishRootOk = existsSync(fishRoot)
  steps.push({
    id: 'fish-root',
    label: '她的状态库（~/.dsh-fish）',
    ok: fishRootOk,
    detail: fishRootOk ? fishRoot : '还没建（第一次收发消息后会出现）',
    fix: fishRootOk ? '' : '正常现象——她第一次收到消息后就会建出来',
    action: '',
    optional: !fishRootOk,
  })

  const required = steps.filter((s) => !s.optional)
  return {
    steps,
    ok: required.every((s) => s.ok),
    channel,
  }
}

/**
 * 执行「一键连接」：检查 + 该改的改（只改**我们自己的**东西）。
 *
 * ⚠ 边界：只写 fish 的 `tools.allow`（放行我们的工具名）。
 *   **不改** fish 的其它配置、**不装**任何插件、**不碰**用户填的 BDUSS、
 *   **不碰** OneBot 那边。装插件得用户自己在市场里点——
 *   插件替别人装东西，后果（版本冲突、装错依赖）不该由我们承担。
 *
 * @param {{ ctx?: any, profileDir?: string, home?: string, config?: any, log?: any }} [opts]
 * @returns {Promise<{ ok: boolean, steps: object[], changed: string[] }>}
 */
export async function runConnect(opts = {}) {
  const log = opts.log
  const before = await inspectConnections(opts)
  const steps = [...before.steps]
  const changed = []

  // ---- 放行工具名（当场换刀）----
  const allowStep = steps.find((s) => s.id === 'allow')
  if (allowStep && !allowStep.ok) {
    const w = writeFishAllow([TOOL_NAME])
    if (!w.ok) {
      allowStep.detail = `放行失败：${w.error}`
      allowStep.ok = false
    } else {
      const refreshed = await refreshFish('')
      if (refreshed.ok) {
        allowStep.ok = true
        allowStep.detail = `已放行 ${TOOL_NAME} 并当场换刀（不用重启她）`
        allowStep.fix = ''
        changed.push(`放行工具 ${TOOL_NAME}`)
        log?.info?.(`一键连接：已放行 ${TOOL_NAME}，当场换刀`)
      } else {
        // 写盘成功但换刀没成功：不能算成功——她此刻还调不到
        allowStep.detail = `已写进白名单，但当场换刀没成功（${refreshed.why || '原因不明'}）——她要下次重启才认`
        allowStep.ok = false
        allowStep.fix = '重启 DSH 让它生效'
        changed.push(`放行工具 ${TOOL_NAME}（待重启生效）`)
        log?.warn?.(`一键连接：已写入 ${TOOL_NAME}，但换刀失败：${refreshed.why}`)
      }
    }
  }

  // ---- 复查：放行后她真的看得见吗 ----
  const after = await inspectConnections(opts)
  const regAfter = after.steps.find((s) => s.id === 'registered')
  const allowAfter = after.steps.find((s) => s.id === 'allow')
  if (regAfter && allowAfter?.ok && !regAfter.ok && regAfter.sure) {
    regAfter.fix = '工具名在宿主名册里找不到——插件可能没加载成功，重启 DSH 再试'
  }

  const required = after.steps.filter((s) => !s.optional)
  const ok = required.every((s) => s.ok)

  return {
    ok,
    steps: after.steps,
    changed,
    channel: after.channel,
    summary: ok
      ? '连上了。'
      : `${required.filter((s) => !s.ok).length} 项还没通：${required.filter((s) => !s.ok).map((s) => s.label).join('、')}`,
  }
}

/**
 * 找 DSH 家目录（供 UI 提示路径）。
 */
export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}
