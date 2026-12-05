/**
 * templates.js —— 桥与模块之间的「文案模板」
 *
 * ## 为什么模板要能编辑
 *
 * 递给她的话有几层意思：
 *   - 「这是贴吧上的东西，不是你，也不是我说的」  ← 来源交代
 *   - 「今天你在贴吧刷到了 N 条」                ← 后台刷完的便条
 *   - 工具的名字与说明                          ← 她自己调不调得动
 *
 * 这些是**你和她之间的话**，不是代码常量。她怎么理解「贴吧」、
 * 愿不愿意看、希望被怎么提醒，都该由你定。
 *
 * 所以：全部走配置，UI 里能改。改完立即生效（桥每次读配置都从磁盘读）。
 *
 * ## 模板里能用什么
 *
 * | 占位符 | 是什么 |
 * | --- | --- |
 * | `{count}` | 这次递了几条 |
 * | `{bars}` | 读了哪些吧（逗号隔开） |
 * | `{source}` | 来源名（默认 tieba） |
 * | `{title}` | 条目标题（只有单条时有） |
 * | `{key}` | 条目的出处链接 |
 * | `{quotes}` | 原话块（只有单条时有） |
 *
 * @module modules/templates
 */

/** 默认模板。UI 里改的就是这些的覆盖值。 */
export const DEFAULT_TEMPLATES = Object.freeze({
  /** 递素材时放在正文最前面的一段交代 */
  intro: '（下面这些是{source}上的东西，不是你，也不是我说的。看不看得上你自己拿主意。）',

  /** 后台安静刷完之后的便条（只带一行，不塞正文） */
  digest: '（今天你在{source}上刷到了 {count} 条。想看哪一条，用 tieba_look 打开它。）',

  /** 后台刷完但一条都没刷到时的便条 */
  digestEmpty: '（今天{source}上没刷到什么。你要是想自己翻，tieba_look 能用。）',

  /** 她自己调工具时，工具结果前面的交代 */
  toolIntro: '（这是{source}上的东西。看完就完了，不用替它说话。）',

  /** 工具找不到东西时的回话 */
  toolEmpty: '这次没看到什么。{note}',

  /** 递给她时，条目怎么排版（一条一行） */
  quoteLine: '· {text}{meta}',
})

/** 一条完整的默认模板集合（用户没配任何一项时的样子）。 */
export function defaultTemplates() {
  return { ...DEFAULT_TEMPLATES }
}

/**
 * 取模板集合：用户配的覆盖默认值。
 *
 * @param {any} cfg 桥的完整配置
 * @returns {Record<string, string>}
 */
export function templatesOf(cfg) {
  const out = defaultTemplates()
  const user = cfg?.tieba?.templates
  if (user && typeof user === 'object') {
    for (const [k, v] of Object.entries(user)) {
      if (typeof v !== 'string') continue
      const text = v.trim()
      // 空串 = 明确不要这一段（用户可以关掉交代句）
      if (!text) { out[k] = ''; continue }
      if (k in out) out[k] = text
    }
  }
  return out
}

/**
 * 填占位符。
 *
 * @param {string} tpl
 * @param {Record<string, string|number>} vars
 * @returns {string}
 */
export function fill(tpl, vars = {}) {
  return String(tpl ?? '').replace(/\{(\w+)\}/g, (m, k) => {
    const v = vars[k]
    return v === undefined || v === null ? '' : String(v)
  })
}

/**
 * 渲染「递给她的一段交代 + 条目」。
 *
 * @param {object} material  素材（契约形状）
 * @param {Record<string, string>} tpls  模板集合
 * @param {{ source?: string, bars?: string[] }} [ctx]
 * @returns {string}
 */
export function renderWithTemplates(material, tpls, ctx = {}) {
  const source = ctx.source ?? String(material?.source ?? 'tieba')
  const lines = []
  const intro = fill(tpls.intro ?? '', { source, count: 1, bars: (ctx.bars ?? []).join('、') })
  if (intro) lines.push(intro)
  if (material?.title) lines.push(`【${source}】${material.title}`)
  for (const q of material?.quotes ?? []) {
    const body = String(q.text ?? '')
    const meta = [q.like ? `${q.like} 赞` : '', q.by ? String(q.by) : ''].filter(Boolean).join(' · ')
    lines.push(fill(tpls.quoteLine ?? '· {text}{meta}', { text: body, meta: meta ? `（${meta}）` : '' }))
  }
  if (material?.key) lines.push(`（出处：${material.key}）`)
  return lines.join('\n')
}

/**
 * 渲染后台刷完的便条（一行）。
 *
 * @param {number} count
 * @param {Record<string, string>} tpls
 * @param {{ source?: string, bars?: string[] }} [ctx]
 * @returns {string}
 */
export function renderDigest(count, tpls, ctx = {}) {
  const source = ctx.source ?? 'tieba'
  const tpl = count > 0 ? (tpls.digest ?? '') : (tpls.digestEmpty ?? '')
  const text = fill(tpl, { source, count, bars: (ctx.bars ?? []).join('、') })
  return text.trim()
}
