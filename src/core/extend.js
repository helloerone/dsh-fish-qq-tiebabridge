/**
 * extend.js —— 给 fish 补充她自己没有的能力
 *
 * ## 问题
 *
 * fish 的工具白名单（`FISH_TOOLS`，19 件）是**写死在代码里**的，
 * 里面没有任何「生图」工具。而 `@kadaliao/dsh-images` 提供了 `generate_image`。
 *
 * ## 能不能直接放行
 *
 * **能。** fish 的 `restrict.js` 里有这么一条：
 *
 *   HER_TOOLS = [...FISH_TOOLS, 'read_image']
 *   allow = [...herToolsNow(), ...cfg.tools.allow]     // 配置里可以额外放行
 *
 * 也就是说 `config.tools.allow` 是**用户额外放行**的入口。
 * 把 `generate_image` 填进去，她就能用了 —— 不用改插件源码。
 *
 * 但有个坑：`restrict()` 只认**宿主此刻真实存在**的工具名，
 * 名字写错会让整个收窄失效（或静默剔除）。所以这个模块要**先探测再写**。
 *
 * ## 这个模块干什么
 *
 * 1. 探测宿主有没有 `generate_image`（读图片插件的 package.json + 实际注册情况）
 * 2. 给出「该往 fish 的 tools.allow 里填什么」的建议
 * 3. 提供一个安全的写入函数（改 fish 的 config.json）
 */

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 已知能补给她「她自己没有」的能力。
 *
 * ⚠ 工具名必须**一字不差**：fish 的 restrict() 拿 restrictableNames 校验，
 *   拼错的名字会被静默剔除（不报错，但她也永远用不到）。
 *   这里的名字都是从各插件源码里抄的常量，不是猜的：
 *   - @kadaliao/dsh-images  index.js:  export const TOOL_NAME = 'generate_image'
 *   - dsh-video-storyboard  src/storyboard/tool-spec.js: 六个 *_TOOL_NAME 常量
 */
export const KNOWN_EXTENSIONS = Object.freeze([
  {
    id: 'image',
    label: '生图',
    tools: ['generate_image'],
    plugin: '@kadaliao/dsh-images',
    why: '她原本不会画画。放行后你让她画一张，她真的能画出来，还能把图发回 QQ。',
    risk: '会花你这台机器上图片模型的额度（按张计费）。',
  },
  {
    id: 'video',
    label: '看视频',
    // ⚠ 全部抄自 dsh-video-storyboard@0.8.1 的源码常量，一字不差：
    //   src/storyboard/tool-spec.js 的 *_TOOL_NAME + name:'video_subtitles'
    //   不要凭印象写（video_watch 就不存在）
    tools: [
      'video_storyboard',
      'video_subtitles',
      'video_probe',
      'video_index',
      'video_zoom',
      'video_locate',
      'video_help',
    ],
    plugin: 'dsh-video-storyboard',
    why: '她本来只能看 B 站视频（自己那套）。放行后本地视频和链接视频也能看、能截图、能定位台词。',
    risk: '抽帧要跑 ffmpeg，吃 CPU 和时间；长视频很慢。',
  },
  {
    id: 'tieba',
    label: '自己翻贴吧',
    // ⚠ 这个工具是**桥自己注册**的（src/modules/tieba-tool.js），
    //   不是别的插件提供的。但放行机制一样：写进 fish 的 tools.allow。
    //   名字必须一字不差 —— fish 的 restrict() 拿 restrictableNames 校验，
    //   拼错会被**静默剔除**（不报错，但她永远用不到）。
    tools: ['tieba_look'],
    plugin: 'dsh-fish-qq-tiebabridge（这个插件自己提供）',
    /** ⚠ 这个工具是桥自己注册的，不在 node_modules 里 → 探测要走另一条路。 */
    selfProvided: true,
    why: '放行后她能自己去贴吧看：某个吧在聊什么、搜一个词、看某一条帖子下面的原话。' +
      '跟 bili_look 一个路子——她想看的时候自己看。',
    risk: '只读，不发帖不签到。但会拿你的贴吧登录态去请求（账号风控自己担）。',
  },
])

/**
 * 探测某个能力当前能不能补。
 *
 * @param {string} pluginName  来源插件包名
 * @param {string[]} toolNames 工具名（至少一个）
 * @param {{ profileDir?: string }} [opts]
 * @returns {{ installed: boolean, dir: string, note: string }}
 */
export function probeExtension(pluginName, toolNames, opts = {}) {
  const profileDir = opts.profileDir
    || join(process.env.DSH_HOME || join(process.env.USERPROFILE || '', '.dsh'), 'profiles', 'desktop')
  const pkgDir = join(profileDir, 'node_modules', ...pluginName.split('/'))
  const names = Array.isArray(toolNames) ? toolNames : [toolNames]

  if (!existsSync(pkgDir)) {
    return { installed: false, dir: pkgDir, note: `没装 ${pluginName}` }
  }

  try {
    const j = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    return {
      installed: true,
      dir: pkgDir,
      note: `已装 ${j.name ?? pluginName}@${j.version ?? '?'}，${names.length} 个工具名需要宿主真的注册才算数`,
    }
  } catch {
    return { installed: true, dir: pkgDir, note: `已装 ${pluginName}，但读不到 package.json` }
  }
}

/**
 * 探测所有已知扩展。
 *
 * ⚠ `selfProvided` 的那些（桥自己注册的工具）不在 node_modules 里，
 *   探测方式不同：看**宿主的工具名册里有没有这个名字**。
 *   `knownTools` 是宿主给的名册（`/extensions` 会去查）。
 *
 * @param {{ profileDir?: string, knownTools?: string[] }} [opts]
 */
export function probeAll(opts = {}) {
  const known = Array.isArray(opts.knownTools) ? opts.knownTools : null
  return KNOWN_EXTENSIONS.map((e) => {
    if (e.selfProvided) {
      if (!known) {
        return {
          ...e,
          installed: true,
          dir: '',
          note: '这个工具由本插件自己注册（放行时一起生效）',
        }
      }
      const missing = e.tools.filter((t) => !known.includes(t))
      return {
        ...e,
        installed: missing.length === 0,
        dir: '',
        note: missing.length
          ? `宿主里还没注册：${missing.join('、')}`
          : '宿主里已注册',
      }
    }
    return {
      ...e,
      ...probeExtension(e.plugin, e.tools, opts),
    }
  })
}

/**
 * 算「要往 fish 的 tools.allow 里加哪些名字」。
 *
 * @param {string[]} current  fish 当前的 tools.allow
 * @param {string[]} wanted   想补的工具名
 * @returns {{ next: string[], added: string[], already: string[] }}
 */
export function planAllow(current, wanted) {
  const cur = Array.isArray(current) ? current.map((x) => String(x ?? '').trim()).filter(Boolean) : []
  const set = new Set(cur)
  const added = []
  const already = []
  for (const w of wanted) {
    const name = String(w ?? '').trim()
    if (!name) continue
    if (set.has(name)) { already.push(name); continue }
    set.add(name)
    added.push(name)
  }
  return { next: [...set], added, already }
}

/**
 * 校验工具名是否真的存在（对着 fish 的 restrictableNames 名单）。
 *
 * ⚠ 为什么需要：fish 的 restrict() 会拿 `restrictableNames` 校验，
 *   不认识的**静默剔除**——不报错，但她也永远用不到。
 *   用户以为加上了，其实是空欢喜。所以写进 allow 之前先对一次名。
 *
 * @param {string[]} wanted
 * @param {string[]} known   宿主真实存在的工具名（可能是空 = 查不到）
 * @returns {{ ok: string[], unknown: string[], sure: boolean }}
 */
export function validateToolNames(wanted, known) {
  const names = (Array.isArray(wanted) ? wanted : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  const pool = Array.isArray(known) ? known.map((x) => String(x ?? '').trim()).filter(Boolean) : []
  if (!pool.length) {
    // 拿不到名册：不冒充结论，全当 ok 但标记 sure=false
    return { ok: names, unknown: [], sure: false }
  }
  const set = new Set(pool)
  return {
    ok: names.filter((n) => set.has(n)),
    unknown: names.filter((n) => !set.has(n)),
    sure: true,
  }
}
