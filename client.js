window.__ModuleLoader__.load({
  id: 'dsh-fish-qq-tiebabridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    // ========== 样式 ==========
    // 全部用宿主主题变量，继承深浅色，不硬编码颜色
    const CSS = `
.fqb-wrap { font-family: inherit; color: var(--dsh-fg, inherit); max-width: 920px; }
.fqb-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--dsh-border, rgba(128,128,128,.25)); margin-bottom: 16px; flex-wrap: wrap; }
.fqb-tab { padding: 8px 14px; border: none; background: transparent; color: inherit; cursor: pointer; opacity: .65;
  border-bottom: 2px solid transparent; font: inherit; font-size: 13px; border-radius: 6px 6px 0 0; }
.fqb-tab:hover { opacity: .9; background: var(--dsh-hover, rgba(128,128,128,.08)); }
.fqb-tab.on { opacity: 1; border-bottom-color: var(--dsh-accent, #247bbf); font-weight: 600; }
.fqb-card { border: 1px solid var(--dsh-border, rgba(128,128,128,.25)); border-radius: 10px; padding: 16px; margin-bottom: 14px;
  background: var(--dsh-bg-2, rgba(128,128,128,.04)); }
.fqb-card h3 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
.fqb-hint { font-size: 12px; opacity: .6; margin: 0 0 12px; line-height: 1.55; }
.fqb-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.fqb-row label { font-size: 13px; min-width: 150px; opacity: .85; }
.fqb-row input[type=text], .fqb-row input[type=password], .fqb-row input[type=number], .fqb-row select {
  flex: 1; min-width: 180px; padding: 6px 9px; border-radius: 6px; font: inherit; font-size: 13px;
  border: 1px solid var(--dsh-border, rgba(128,128,128,.35));
  background: var(--dsh-input-bg, transparent); color: inherit; }
.fqb-row input:focus, .fqb-row select:focus { outline: 2px solid var(--dsh-accent, #247bbf); outline-offset: -1px; }
.fqb-btn { padding: 6px 14px; border-radius: 6px; border: 1px solid var(--dsh-border, rgba(128,128,128,.35));
  background: var(--dsh-btn-bg, transparent); color: inherit; cursor: pointer; font: inherit; font-size: 13px; }
.fqb-btn:hover:not(:disabled) { background: var(--dsh-hover, rgba(128,128,128,.1)); }
.fqb-btn:disabled { opacity: .45; cursor: default; }
.fqb-btn.primary { background: var(--dsh-accent, #247bbf); color: #fff; border-color: transparent; }
.fqb-btn.primary:hover:not(:disabled) { filter: brightness(1.1); }
.fqb-btn.danger { color: #e5484d; border-color: rgba(229,72,77,.4); }
.fqb-note { font-size: 12px; margin: 8px 0 0; }
.fqb-note.ok { color: #30a46c; }
.fqb-note.err { color: #e5484d; }
.fqb-badge { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 2px 8px;
  border-radius: 999px; background: rgba(128,128,128,.12); }
.fqb-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.fqb-dot.on { background: #30a46c; }
.fqb-dot.off { background: #e5484d; }
.fqb-dot.warn { background: #f5a623; }
.fqb-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.fqb-stat { padding: 10px 12px; border-radius: 8px; background: rgba(128,128,128,.07); }
.fqb-stat b { display: block; font-size: 19px; font-weight: 600; font-variant-numeric: tabular-nums; }
.fqb-stat span { font-size: 11.5px; opacity: .6; }
.fqb-log { font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; line-height: 1.6;
  max-height: 300px; overflow: auto; padding: 10px; border-radius: 8px;
  background: rgba(128,128,128,.08); white-space: pre-wrap; word-break: break-all; }
.fqb-chk { display: flex; gap: 10px; align-items: flex-start; padding: 9px 0;
  border-bottom: 1px solid rgba(128,128,128,.12); }
.fqb-chk:last-child { border-bottom: none; }
.fqb-chk-body { flex: 1; min-width: 0; }
.fqb-chk-title { font-size: 13px; font-weight: 500; }
.fqb-chk-detail { font-size: 12px; opacity: .7; margin-top: 2px; word-break: break-word; }
.fqb-chk-fix { font-size: 12px; color: #f5a623; margin-top: 4px; }
.fqb-code { font-family: ui-monospace, Consolas, monospace; font-size: 11.5px;
  background: rgba(128,128,128,.12); padding: 2px 5px; border-radius: 4px; }
.fqb-empty { text-align: center; padding: 28px; opacity: .5; font-size: 13px; }
`

    // ========== API ==========
    //
    // 用相对路径 fetch，不碰 ctx.connection。
    //
    // · ctx.connection：Cordis 的 ctx 是代理，没在 inject 里声明过的服务一访问就抛
    //   "cannot get property \"connection\" without inject"。不用它。
    // · 绝对 URL（http://127.0.0.1:17892/...）：那是插件自建端口，**跨域**，
    //   宿主不回 CORS 头 → 浏览器直接拦掉。而且端口写死，宿主换端口就废。
    //
    // 现在插件把路由注册到宿主 webServer 上（src/index.js 的 startHostRoutes），
    // 所以 `/dsh-fish-qq/*` 就住在网页自己的源下：同源、无跨域、端口无关。
    const PREFIX = '/dsh-fish-qq'
    /** 诊断用：UI 自己的版本号，一眼看出浏览器里加载的是哪份代码。 */
    const UI_VERSION = '0.8.0'
    const API_BASE = PREFIX

    /**
     * 贴吧素材的默认文案（跟 src/modules/templates.js 的 DEFAULT_TEMPLATES 对齐）。
     *
     * ⚠ 两边要一致：这里给用户看「现在是什么样」，那边才是真正用的。
     *   改了一边记得改另一边（测试里有一条在盯这个）。
     */
    const DEFAULT_TPL = {
      intro: '（下面这些是{source}上的东西，不是你，也不是我说的。看不看得上你自己拿主意。）',
      digest: '（今天你在{source}上刷到了 {count} 条。想看哪一条，用 tieba_look 打开它。）',
      digestEmpty: '（今天{source}上没刷到什么。你要是想自己翻，tieba_look 能用。）',
      toolIntro: '（这是{source}上的东西。看完就完了，不用替它说话。）',
      toolEmpty: '这次没看到什么。{note}',
      quoteLine: '· {text}{meta}',
    }

    function makeApi() {
      async function call(path, opts) {
        // ⚠ 必须带 cache-busting 参数。
        //   宿主给客户端脚本的响应头是 `public, max-age=31536000, immutable`
        //   （一年！），URL 里的 rev 是**宿主启动时**算的内容哈希。
        //   我改了 client.js 之后，宿主的 rev 没重算 → 浏览器继续用旧脚本。
        //   这就是「UI 显示 (未配) / undefined:undefined，而后端明明有值」的原因。
        //   加个时间戳让每次请求都绕过缓存，拿到的一定是此刻的后端真相。
        const url = PREFIX + path + (path.includes('?') ? '&' : '?') + '_t=' + Date.now()
        void opts
        try {
          const r = await fetch(url, {
            method: opts?.method || 'GET',
            headers: { 'content-type': 'application/json', ...(opts?.headers || {}) },
            body: opts?.body
              ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body))
              : undefined,
            // 不走缓存：状态页要的是此刻的真相
            cache: 'no-store',
          })
          const text = await r.text()
          let json = null
          try { json = JSON.parse(text) } catch { /* 非 JSON，留 null */ }
          if (!json) {
            return { error: r.ok ? text : `HTTP ${r.status}：${text.slice(0, 200)}` }
          }
          return json
        } catch (err) {
          return { error: `请求失败：${err?.message ?? err}` }
        }
      }
      return {
        health: () => call('/health'),
        state: () => call('/state'),
        selfcheck: () => call('/selfcheck'),
        getConfig: () => call('/config'),
        saveConfig: (patch) => call('/config', { method: 'POST', body: patch }),
        detectSelf: () => call('/detect-self', { method: 'POST' }),
        testSay: (text) => call('/test-say', { method: 'POST', body: { text } }),
        extensions: () => call('/extensions'),
        allowTools: (tools) => call('/extensions/allow', { method: 'POST', body: { tools } }),
        /** 一键连接：GET = 只检查，POST = 执行 */
        connect: () => call('/connect'),
        runConnect: () => call('/connect', { method: 'POST' }),
      }
    }

    // ========== 小部件 ==========
    function Dot({ on, warn }) {
      return h('span', { className: 'fqb-dot ' + (warn ? 'warn' : on ? 'on' : 'off') })
    }

    function Badge({ on, warn, children }) {
      return h('span', { className: 'fqb-badge' }, h(Dot, { on, warn }), children)
    }

    function Field({ label, hint, children }) {
      return h('div', { className: 'fqb-row' },
        h('label', null, label),
        children,
        hint ? null : null,
      )
    }

    function TextInput({ value, onChange, placeholder, type = 'text', disabled }) {
      return h('input', {
        type, value: value ?? '', placeholder, disabled,
        onChange: (e) => onChange(e.target.value),
      })
    }

    // ========== 面板：总览 ==========
    function OverviewPanel({ api, tick }) {
      const [state, setState] = useState(null)
      const [err, setErr] = useState('')

      useEffect(() => {
        let dead = false
        api.state().then((s) => { if (!dead) setState(s) }).catch((e) => { if (!dead) setErr(String(e?.message ?? e)) })
        return () => { dead = true }
      }, [tick])

      if (err) return h('div', { className: 'fqb-card' }, h('p', { className: 'fqb-note err' }, '读不到状态：' + err))
      if (!state) return h('div', { className: 'fqb-empty' }, '加载中…')

      const ob = state.onebot || {}
      const st = state.stats || {}
      return h('div', null,
        // 诊断行：一眼看出「UI 拿到的是哪份数据、连的哪个地址」。
        // 之前 UI 显示 (未配) / undefined:undefined 而后端明明有值，
        // 就是分不清「后端没数据」还是「UI 拿错地址」——这行就是用来分清的。
        h('div', { className: 'fqb-card', style: { padding: '8px 12px' } },
          h('span', { className: 'fqb-code' }, 'UI v' + UI_VERSION),
          h('span', { className: 'fqb-code' }, 'GET ' + API_BASE + '/state'),
          h('span', { className: 'fqb-code' }, 'keys=' + Object.keys(state).length),
          h('span', { className: 'fqb-code' }, 'ver=' + (state.version ?? '?')),
        ),
        // 连接状态
        h('div', { className: 'fqb-card' },
          h('h3', null, '连接状态'),
          h('div', { className: 'fqb-row', style: { gap: 18 } },
            h(Badge, { on: state.enabled }, '总开关' + (state.enabled ? '开' : '关')),
            h(Badge, { on: ob.connected }, 'OneBot ' + (ob.connected ? '已连' : '未连')),
            // UI 这条路走的是宿主同源路由；「管理口」是插件自建端口（OneBot HTTP 兜底用）
            h(Badge, { on: state.listen?.sameOrigin }, '同源路由 ' + (state.listen?.sameOrigin ? '已挂' : '没挂')),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: 10, marginBottom: 0 } },
            h('span', null, 'OneBot：'), h('span', { className: 'fqb-code' }, ob.ws || '(未配)'),
            h('span', null, '　·　'), h('span', null, 'fish：'), h('span', { className: 'fqb-code' }, `${state.fish?.host}:${state.fish?.port}`),
            h('span', null, '　·　'), h('span', null, '管理口：'), h('span', { className: 'fqb-code' }, `${state.listen?.host}:${state.listen?.port}`),
          ),
          ob.error ? h('p', { className: 'fqb-note err' }, 'OneBot 错误：' + ob.error) : null,
          state.listen?.sameOrigin === false
            ? h('p', { className: 'fqb-note err' }, '宿主同源路由没挂上：UI 面板会一直报错，请重启 DSH 让插件重新注册。')
            : null,
        ),
        // 统计
        h('div', { className: 'fqb-card' },
          h('h3', null, '计数'),
          h('p', { className: 'fqb-hint' }, '从插件启动到现在。'),
          h('div', { className: 'fqb-grid' },
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.received ?? 0)), h('span', null, '收到消息')),
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.forwarded ?? 0)), h('span', null, '转给 fish')),
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.replied ?? 0)), h('span', null, '她回了')),
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.sent ?? 0)), h('span', null, '发回 QQ')),
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.skipped ?? 0)), h('span', null, '跳过')),
            h('div', { className: 'fqb-stat' }, h('b', null, String(st.failed ?? 0)), h('span', null, '失败')),
          ),
          h('p', { className: 'fqb-hint', style: { margin: '8px 0 0', fontSize: 11.5 } },
            '另有 ' + String(st.events ?? 0) + ' 条心跳/通知事件已单独计数'
            + '（NapCat 每 3 秒一条，不算消息，不进「最近处理」）。'),
        ),
        // 能力：语音识别
        h('div', { className: 'fqb-card' },
          h('h3', null, '能力'),
          h('div', { className: 'fqb-row' },
            h(Badge, { on: state.asr?.configured, warn: !state.asr?.configured }, '语音转文字'),
            h('span', { style: { flex: 1, fontSize: 12, opacity: .6 } },
              state.asr?.via === 'host'
                ? '走宿主服务（本地模型）'
                : state.asr?.via === 'api'
                  ? '走 API Key'
                  : state.asr?.via === 'command'
                    ? '走本地命令'
                    : '没配，语音只留占位'),
          ),
          state.asr?.providers?.length
            ? h('div', { style: { marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' } },
                state.asr.providers.map((pv) => h('span', {
                  key: pv.id, className: 'fqb-code', style: { opacity: pv.ready ? 1 : .45 },
                }, pv.id + (pv.ready ? ' ✓' : '（待唤醒）'))))
            : null,
        ),
        // 最近处理
        h('div', { className: 'fqb-card' },
          h('h3', null, '最近处理'),
          h('p', { className: 'fqb-hint' }, '为什么转、为什么不转，一目了然。'),
          (state.recent && state.recent.length)
            ? h('div', { className: 'fqb-log' }, state.recent.slice(0, 30).map((r, i) => {
              const t = new Date(r.at).toLocaleTimeString('zh-CN')
              let line = `${t}  ${r.kind}`
              if (r.why) line += `  ${r.why}`
              if (r.group) line += `  群${r.group}`
              if (r.speaker) line += `  ${r.speaker}`
              if (r.chars) line += `  ${r.chars}字`
              if (r.ms) line += `  ${r.ms}ms`
              if (r.media) line += `  [${r.media}]`
              if (r.error) line += `  ✗ ${r.error}`
              return h('div', { key: i }, line)
            }))
            : h('div', { className: 'fqb-empty' }, '还没有处理过消息'),
        ),
        // 接听窗口
        (state.listening && state.listening.length)
          ? h('div', { className: 'fqb-card' },
            h('h3', null, '接听窗口'),
            h('p', { className: 'fqb-hint' }, '被 @ 之后，这些群还会接着听几句。'),
            state.listening.map((w, i) => h('div', { key: i, className: 'fqb-row' },
              h('span', { className: 'fqb-code' }, w.key),
              h('span', null, `剩 ${w.left} 条`),
              h('span', { style: { opacity: .6 } }, `剩 ${w.secondsLeft} 秒`),
            )),
          )
          : null,
      )
    }

    // ========== 面板：设置 ==========
    function SettingsPanel({ api, onSaved }) {
      const [cfg, setCfg] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState(null)
      const [dirty, setDirty] = useState(false)
      const [loading, setLoading] = useState(true)
      /** 状态页数据：模块的运行时诊断（连上了没、刷到多少） */
      const [st, setSt] = useState(null)
      /** 贴吧素材模块的状态（从状态页里取） */
      const tb = st?.modules?.['tieba-materials'] ?? null
      /** 一键连接：正在跑吗 */
      const [connecting, setConnecting] = useState(false)
      /** 一键连接：结果（步骤清单 + 改了什么） */
      const [connectResult, setConnectResult] = useState(null)
      /** 一键连接：顶部一句话 */
      const [connectMsg, setConnectMsg] = useState(null)

      /** 检查清单：从状态页拿（进页面就有），跑完再用新结果覆盖。 */
      const connectSteps = connectResult?.steps ?? (st?.connect?.steps ?? [])

      // ⚠ 依赖数组必须跟着 api 走。
      //   api 是 useMemo(() => makeApi(), []) 出来的，引用稳定；
      //   但如果依赖写空数组而 api 换了一次引用，effect 就不会重跑，
      //   配置永远停在「加载中…」。这里显式列出 api，别偷懒。
      useEffect(() => {
        let dead = false
        setLoading(true)
        const timer = setTimeout(() => {
          if (!dead) setNote({ ok: false, text: '读配置超时（5 秒）。插件管理口可能没起来——确认 DSH 里 dsh-fish-qq-tiebabridge 是 enabled。' })
        }, 5000)
        api.getConfig()
          .then((r) => {
            if (dead) return
            if (r?.error) setNote({ ok: false, text: '读配置失败：' + r.error })
            setCfg(r?.config ?? null)
          })
          .catch((e) => { if (!dead) setNote({ ok: false, text: String(e?.message ?? e) }) })
          .finally(() => { if (!dead) { clearTimeout(timer); setLoading(false) } })
        // 状态页：模块的连接情况（连上了没、刷到多少条）
        api.state()
          .then((r) => { if (!dead) setSt(r) })
          .catch(() => {})
        return () => { dead = true; clearTimeout(timer) }
      }, [api])

      const set = useCallback((path, value) => {
        setCfg((prev) => {
          if (!prev) return prev
          const next = JSON.parse(JSON.stringify(prev))
          const parts = path.split('.')
          let cur = next
          for (let i = 0; i < parts.length - 1; i++) {
            if (!cur[parts[i]]) cur[parts[i]] = {}
            cur = cur[parts[i]]
          }
          cur[parts[parts.length - 1]] = value
          return next
        })
        setDirty(true)
      }, [])

      /** 改模板里的一项。 */
      const setTpl = useCallback((key, value) => {
        set('tieba.templates.' + key, value)
      }, [set])

      async function save() {
        if (!cfg) return
        setBusy(true)
        setNote(null)
        try {
          const r = await api.saveConfig(cfg)
          if (r?.ok) {
            setNote({ ok: true, text: '已保存' + (r.config?.listenPort !== cfg.listenPort ? '（端口变了，管理口正在重启）' : '') })
            setDirty(false)
            onSaved?.()
            // 保存后重拉状态：模块的连接情况、后台刷到多少条都会变
            api.state().then((s) => setSt(s)).catch(() => {})
          } else {
            setNote({ ok: false, text: r?.error || '保存失败' })
          }
        } catch (e) {
          setNote({ ok: false, text: String(e?.message ?? e) })
        } finally {
          setBusy(false)
        }
      }

      /**
       * 一键连接。
       *
       * 后端只改**自己**的东西（放行工具名 + 当场换刀），
       * 别的都只检查、只报告。前端不做任何本地判断——
       * 「连上了没」以后端返回为准，免得两边算法不一样。
       */
      async function doConnect() {
        setConnecting(true)
        setConnectMsg(null)
        try {
          const r = await api.runConnect()
          if (r?.error) {
            setConnectMsg({ ok: false, text: r.error })
            setConnectResult(null)
            return
          }
          setConnectResult(r)
          setConnectMsg({ ok: Boolean(r.ok), text: r.summary || (r.ok ? '连上了。' : '还没全通。') })
          // 跑完重拉状态：连接状态变了（放行生效、池子里的东西变了）
          api.state().then((s) => setSt(s)).catch(() => {})
        } catch (e) {
          setConnectMsg({ ok: false, text: String(e?.message ?? e) })
        } finally {
          setConnecting(false)
        }
      }

      async function detectSelf() {
        setBusy(true)
        setNote(null)
        try {
          const r = await api.detectSelf()
          if (r?.ok) {
            set('selfQQ', r.selfQQ)
            setNote({ ok: true, text: `探测到机器人：${r.nickname}(${r.selfQQ})` })
          } else {
            setNote({ ok: false, text: r?.error || '探测失败' })
          }
        } catch (e) {
          setNote({ ok: false, text: String(e?.message ?? e) })
        } finally {
          setBusy(false)
        }
      }

      async function testSay() {
        setBusy(true)
        setNote(null)
        try {
          const r = await api.testSay('桥接测试：这条是从设置页发过去的。')
          if (r?.ok) setNote({ ok: true, text: `她回了：${(r.reply || '(没说话)').slice(0, 80)}` })
          else setNote({ ok: false, text: r?.error || '测试失败' })
        } catch (e) {
          setNote({ ok: false, text: String(e?.message ?? e) })
        } finally {
          setBusy(false)
        }
      }

      if (!cfg) {
        return h('div', null,
          h('div', { className: 'fqb-empty' },
            loading ? '加载配置…' : '配置没读到'),
          note ? h('p', { className: 'fqb-note ' + (note.ok ? 'ok' : 'err') }, note.text) : null,
          h('p', { className: 'fqb-hint', style: { textAlign: 'center' } },
            '插件管理口：', h('span', { className: 'fqb-code' }, API_BASE),
            '　·　UI v', h('span', { className: 'fqb-code' }, UI_VERSION),
          ),
        )
      }

      const groupsText = (cfg.groups?.allow || []).join('\n')

      return h('div', null,
        // 总开关
        h('div', { className: 'fqb-card' },
          h('h3', null, '总开关'),
          h('p', { className: 'fqb-hint' }, '关着的时候：收到的消息一律不转，什么都不做。'),
          h('div', { className: 'fqb-row' },
            h('label', null, '启用'),
            h('input', {
              type: 'checkbox', checked: cfg.enabled === true,
              onChange: (e) => set('enabled', e.target.checked),
            }),
            h('span', { style: { fontSize: 12, opacity: .6 } }, cfg.enabled ? '会转发' : '不转发'),
          ),
        ),

        // 认人
        h('div', { className: 'fqb-card' },
          h('h3', null, '认人'),
          h('p', { className: 'fqb-hint' },
            '这两项决定她认不认得人。填错会污染她的记忆——别人的话会被当成你说的。',
          ),
          h(Field, { label: '你自己的 QQ 号' },
            h(TextInput, {
              value: cfg.ownerQQ, placeholder: '例：你的 QQ 号',
              onChange: (v) => set('ownerQQ', v.trim()),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '群里只有这个号说的话才算「你本人」。不填的话，你在群里也会被当成群友。',
          ),
          h(Field, { label: '机器人自己的 QQ' },
            h('div', { style: { display: 'flex', gap: 8, flex: 1 } },
              h(TextInput, {
                value: cfg.selfQQ, placeholder: '例：机器人的 QQ 号',
                onChange: (v) => set('selfQQ', v.trim()),
              }),
              h('button', { className: 'fqb-btn', onClick: detectSelf, disabled: busy }, '自动探测'),
            ),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '必须填。不填可能把她自己发的消息再转给她，形成死循环，一次就能烧掉大量额度。',
          ),
        ),

        // 连接
        h('div', { className: 'fqb-card' },
          h('h3', null, '连接'),
          h('p', { className: 'fqb-hint' }, 'OneBot 走 WebSocket 时不用改 NapCat 配置。'),
          h(Field, { label: '连接方式' },
            h('select', { value: cfg.onebotMode, onChange: (e) => set('onebotMode', e.target.value) },
              h('option', { value: 'ws' }, 'WebSocket（推荐）'),
              h('option', { value: 'http' }, 'HTTP 上报'),
            ),
          ),
          cfg.onebotMode === 'ws' ? [
            h(Field, { key: 'ws', label: 'OneBot WS 地址' },
              h(TextInput, { value: cfg.onebotWs, placeholder: 'ws://127.0.0.1:3001', onChange: (v) => set('onebotWs', v.trim()) }),
            ),
            h(Field, { key: 'wst', label: 'WS Token' },
              h(TextInput, { type: 'password', value: cfg.onebotWsToken, placeholder: 'NapCat 的 websocketServers[].token', onChange: (v) => set('onebotWsToken', v) }),
            ),
          ] : [
            h(Field, { key: 'api', label: 'OneBot HTTP 地址' },
              h(TextInput, { value: cfg.onebotApi, placeholder: 'http://127.0.0.1:3000', onChange: (v) => set('onebotApi', v.trim()) }),
            ),
          ],
          h(Field, { label: 'fish 桥接端口' },
            h(TextInput, {
              type: 'number', value: cfg.fishPort,
              onChange: (v) => set('fishPort', Number(v) || 1),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '要和 fish 设置页「桥接投递口」的端口一致。',
          ),
          h(Field, { label: '管理端口' },
            h(TextInput, {
              type: 'number', value: cfg.listenPort,
              onChange: (v) => set('listenPort', Number(v) || 17892),
            }),
          ),
        ),

        // 群
        h('div', { className: 'fqb-card' },
          h('h3', null, '群'),
          h('p', { className: 'fqb-hint' }, '一行一个群号。空 = 一个群都不接。'),
          h('div', { className: 'fqb-row', style: { alignItems: 'flex-start' } },
            h('label', { style: { paddingTop: 6 } }, '群白名单'),
            h('textarea', {
              value: groupsText,
              rows: 5,
              placeholder: '群号一\n另一个群号',
              style: {
                flex: 1, minWidth: 180, padding: '6px 9px', borderRadius: 6, font: 'inherit', fontSize: 13,
                border: '1px solid var(--dsh-border, rgba(128,128,128,.35))',
                background: 'var(--dsh-input-bg, transparent)', color: 'inherit', resize: 'vertical',
                fontFamily: 'ui-monospace, Consolas, monospace',
              },
              onChange: (e) => set('groups.allow', e.target.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)),
            }),
          ),
          h(Field, { label: '群里必须 @ 她' },
            h('input', {
              type: 'checkbox', checked: cfg.groups?.requireAt !== false,
              onChange: (e) => set('groups.requireAt', e.target.checked),
            }),
          ),
          h(Field, { label: '唤醒词（逗号隔开）' },
            h(TextInput, {
              value: (cfg.groups?.keywords ?? []).join(', '),
              placeholder: '鱼，大肥鱼，ai',
              // UI 上是逗号隔开的字符串，存进 config 的是数组
              onChange: (v) => set('groups.keywords', String(v).split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean)),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '群里说到其中任意一个就唤醒她（不用 @）。全半角都行、AI/ai 不分大小写。留空 = 只认 @。',
          ),
          h(Field, { label: '唤醒时带几条上文' },
            h(TextInput, {
              type: 'number', value: cfg.groups?.contextMessages ?? 5,
              onChange: (v) => set('groups.contextMessages', Number(v) || 0),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '她被叫到时，把群里刚才的对话一起带过去，省得「帮我看看这个」→「看什么？」。0 = 不带。',
          ),
          h(Field, { label: '读被引用的原文' },
            h('input', {
              type: 'checkbox', checked: cfg.behavior?.fetchReplied !== false,
              onChange: (e) => set('behavior.fetchReplied', e.target.checked),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '有人引用一条消息再喊她时，回查被引用那条的原文一起带过去。关掉就只当引用了个空。',
          ),
          h(Field, { label: '@ 之后接着听几条' },
            h(TextInput, {
              type: 'number', value: cfg.groups?.listenAfter ?? 5,
              onChange: (v) => set('groups.listenAfter', Number(v) || 0),
            }),
          ),
          h(Field, { label: '接着听多少秒' },
            h(TextInput, {
              type: 'number', value: cfg.groups?.listenSeconds ?? 120,
              onChange: (v) => set('groups.listenSeconds', Number(v) || 0),
            }),
          ),
        ),

        // 媒体
        h('div', { className: 'fqb-card' },
          h('h3', null, '媒体'),
          h('p', { className: 'fqb-hint' }, '图片能真看见；语音要转文字；视频抽一帧。'),
          h(Field, { label: '转发图片' },
            h('input', {
              type: 'checkbox', checked: cfg.media?.image !== false,
              onChange: (e) => set('media.image', e.target.checked),
            }),
          ),
          h(Field, { label: '语音识别 API Key' },
            h(TextInput, {
              type: 'password', value: cfg.asr?.apiKey,
              placeholder: '硅基流动的 Key，填了就不用本地命令',
              onChange: (v) => set('asr.apiKey', v.trim()),
            }),
          ),
          h(Field, { label: '语音识别模型' },
            h(TextInput, {
              value: cfg.asr?.model, placeholder: 'FunAudioLLM/SenseVoiceSmall',
              onChange: (v) => set('asr.model', v.trim()),
            }),
          ),
          h(Field, { label: '或：本地转写命令' },
            h(TextInput, {
              value: cfg.media?.speechToText,
              placeholder: 'whisper {file} --model small',
              onChange: (v) => set('media.speechToText', v),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            'API Key 优先。都没配的话，语音只记成 [语音] 占位。',
          ),
          h(Field, { label: 'ffmpeg 路径' },
            h(TextInput, {
              value: cfg.media?.ffmpegPath, placeholder: '留空 = 用 PATH 里的',
              onChange: (v) => set('media.ffmpegPath', v.trim()),
            }),
          ),
          h(Field, { label: '发回她画的图' },
            h('input', {
              type: 'checkbox', checked: cfg.media?.outboundImage !== false,
              onChange: (e) => set('media.outboundImage', e.target.checked),
            }),
          ),
          h(Field, { label: '图多久内算新的（秒）' },
            h(TextInput, {
              type: 'number', value: Math.round((cfg.media?.outboundImageWindowMs ?? 120000) / 1000),
              onChange: (v) => set('media.outboundImageWindowMs', (Number(v) || 120) * 1000),
            }),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
            '她画完图，桥侧按这个时间窗去把新图发回群里。超窗的旧图不重发。',
          ),
        ),

        // ---- 一键连接 ----
        h('div', { className: 'fqb-card' },
          h('h3', null, '一键连接'),
          h('p', { className: 'fqb-hint' },
            '点一下，它会检查本机该有的东西有没有、谁在管消息通道、她调不调得到那只手，' +
            '并且把能自己补的补上（放行工具名、当场换刀）。',
          ),
          h('p', { className: 'fqb-hint', style: { margin: '4px 0 0' } },
            '它只改**自己**的东西：放行工具名。不替你装插件、不改 fish 的其它配置、' +
            '不碰你填的 BDUSS、不碰 OneBot 那边——要装什么插件，你自己点一下更放心。',
          ),

          h('div', { className: 'fqb-row', style: { marginTop: 10, gap: 8 } },
            h('button', {
              className: 'fqb-btn primary',
              disabled: connecting,
              onClick: () => doConnect(),
            }, connecting ? '正在连接…' : (connectResult ? '再连一次' : '一键连接')),
            connectResult?.changed?.length
              ? h('span', { className: 'fqb-note ok', style: { margin: 0 } },
                  '✓ ' + connectResult.changed.join('、'))
              : null,
            connectMsg
              ? h('span', {
                  className: 'fqb-note ' + (connectMsg.ok ? 'ok' : 'err'),
                  style: { margin: 0 },
                }, connectMsg.text)
              : null,
          ),

          // 检查清单
          connectSteps.length
            ? h('div', { style: { marginTop: 12 } },
                connectSteps.map((s) => h('div', {
                  key: s.id,
                  style: { display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8 },
                },
                  h('span', { style: { flex: 'none', marginTop: 1 } },
                    h(Dot, { on: s.ok, warn: !s.ok && !s.optional })),
                  h('div', { style: { minWidth: 0 } },
                    h('div', { style: { fontSize: 13 } },
                      h('strong', null, s.label),
                      s.optional ? h('span', { className: 'fqb-hint', style: { marginLeft: 6 } }, '（可选）') : null,
                    ),
                    h('div', { className: 'fqb-hint', style: { marginTop: 2 } }, s.detail),
                    (!s.ok && s.fix)
                      ? h('div', { className: 'fqb-note err', style: { marginTop: 3 } }, '→ ' + s.fix)
                      : null,
                  ),
                )),
              )
            : h('p', { className: 'fqb-hint', style: { marginTop: 10 } },
                '（点「一键连接」开始检查）'),
        ),

        // 模块：贴吧素材
        h('div', { className: 'fqb-card' },
          h('h3', null, '模块 · 贴吧素材'),
          h('p', { className: 'fqb-hint' },
            '把你在贴吧刷到的帖子，按「带出处、带原话」的方式递给她，由她自己判断认不认。',
          ),
          h('p', { className: 'fqb-hint', style: { margin: '4px 0 0' } },
            '它不做什么：不改她的人设（人设是她的时间线，塞外部语料是替换不是学习）、' +
            '不代她下判断（贴吧是别人的话，她可以不同意）、不碰贴吧账号（只读，不发帖不签到）。',
          ),

          // ---- 连接状态 ----
          h('div', { className: 'fqb-row', style: { marginTop: 10, gap: 14 } },
            h(Badge, { on: tb?.diag?.available, warn: !tb?.diag?.available },
              tb?.diag?.available ? '已连上' : '没连上'),
            h(Badge, { on: tb?.enabled, warn: !tb?.enabled },
              tb?.enabled ? '已启用' : '未启用'),
            h(Badge, { on: (tb?.diag?.browsed ?? 0) > 0 },
              `后台刷到 ${tb?.diag?.browsed ?? 0} 条`),
            tb?.diag?.pool
              ? h(Badge, { on: true }, `池子里 ${tb.diag.pool} 条`)
              : null,
          ),
          !tb?.diag?.available
            ? h('p', { className: 'fqb-note err', style: { margin: '6px 0 0' } },
                '⚠ ' + (tb?.diag?.reason || '刷贴吧插件（dsh-tieba-dive）没装，或它自己的 MCP server 不在位。'))
            : tb?.diag?.lastError
              ? h('p', { className: 'fqb-note err', style: { margin: '6px 0 0' } },
                  '最近一次出错：' + tb.diag.lastError)
              : h('p', { className: 'fqb-note ok', style: { margin: '6px 0 0' } },
                  '✓ 接得上：' + (tb?.diag?.mcpPath || '')),

          // ---- 开关与参数 ----
          h('div', { style: { marginTop: 12 } },
            h(Field, { label: '启用' },
              h('input', {
                type: 'checkbox', checked: cfg.tieba?.enabled === true,
                onChange: (e) => set('tieba.enabled', e.target.checked),
              }),
            ),
            h(Field, { label: '读哪些吧（逗号隔开）' },
              h(TextInput, {
                value: (cfg.tieba?.bars || []).join(','),
                placeholder: '大肥鱼,deepseek,孙笑川',
                onChange: (v) => set('tieba.bars', String(v).split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean)),
              }),
            ),
            h(Field, { label: '递给她时怎么称呼这个来源' },
              h(TextInput, {
                value: cfg.tieba?.sourceLabel ?? '贴吧',
                placeholder: '贴吧',
                onChange: (v) => set('tieba.sourceLabel', v.trim() || '贴吧'),
              }),
            ),
            h(Field, { label: '什么时候递给她' },
              h('select', {
                value: cfg.tieba?.cadence ?? 'daily',
                onChange: (e) => set('tieba.cadence', e.target.value),
              },
                h('option', { value: 'daily' }, '每天第一次'),
                h('option', { value: 'every' }, '每次'),
              ),
            ),
            h(Field, { label: '每次递几条' },
              h(TextInput, {
                type: 'number', value: cfg.tieba?.limit ?? 1,
                onChange: (v) => set('tieba.limit', Number(v) || 1),
              }),
            ),
            h('p', { className: 'fqb-hint', style: { marginTop: -4, fontSize: 11.5 } },
              '私聊一律递；群里只在被唤醒（@ 她或喊她名字）时递。'),
          ),

          // ---- 主动刷 ----
          h('div', { style: { marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.08)' } },
            h('p', { className: 'fqb-hint', style: { margin: '0 0 6px' } },
              '主动刷（跟刷 B 站一个路子）：后台安静刷，只记账不叫醒、不塞正文。' +
              '刷到的进池子，她被叫住时从池子里挑一条递给她；她也可以自己调 tieba_look 去翻。'),
            h(Field, { label: '开主动刷' },
              h('input', {
                type: 'checkbox', checked: cfg.tieba?.autoBrowse === true,
                onChange: (e) => set('tieba.autoBrowse', e.target.checked),
              }),
            ),
            h(Field, { label: '一天刷几趟' },
              h(TextInput, {
                type: 'number', value: cfg.tieba?.browsePerDay ?? 2,
                onChange: (v) => set('tieba.browsePerDay', Number(v) || 0),
              }),
            ),
            h(Field, { label: '每趟刷几个帖子' },
              h(TextInput, {
                type: 'number', value: cfg.tieba?.browsePerRound ?? 2,
                onChange: (v) => set('tieba.browsePerRound', Number(v) || 1),
              }),
            ),
            h(Field, { label: '两趟至少隔几分钟' },
              h(TextInput, {
                type: 'number', value: cfg.tieba?.browseGapMin ?? 30,
                onChange: (v) => set('tieba.browseGapMin', Number(v) || 30),
              }),
            ),
            h(Field, { label: '带一句「今天刷到了 N 条」' },
              h('input', {
                type: 'checkbox', checked: cfg.tieba?.digest !== false,
                onChange: (e) => set('tieba.digest', e.target.checked),
              }),
            ),
          ),

          // ---- 文案模板 ----
          h('div', { style: { marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.08)' } },
            h('p', { className: 'fqb-hint', style: { margin: '0 0 4px' } },
              '递给她的话（都能改）。占位符：{count} 条数、{source} 来源、{bars} 吧名、' +
              '{title} 标题、{key} 链接、{text} 原话、{meta} 赞数与楼层。留空 = 不要那一段。'),
            h(Field, { label: '递素材时的交代' },
              h(TextInput, {
                value: cfg.tieba?.templates?.intro ?? DEFAULT_TPL.intro,
                onChange: (v) => setTpl('intro', v),
              }),
            ),
            h(Field, { label: '后台刷完的便条' },
              h(TextInput, {
                value: cfg.tieba?.templates?.digest ?? DEFAULT_TPL.digest,
                onChange: (v) => setTpl('digest', v),
              }),
            ),
            h(Field, { label: '她自己调工具时的交代' },
              h(TextInput, {
                value: cfg.tieba?.templates?.toolIntro ?? DEFAULT_TPL.toolIntro,
                onChange: (v) => setTpl('toolIntro', v),
              }),
            ),
            h(Field, { label: '每条原话怎么排' },
              h(TextInput, {
                value: cfg.tieba?.templates?.quoteLine ?? DEFAULT_TPL.quoteLine,
                onChange: (v) => setTpl('quoteLine', v),
              }),
            ),
          ),
        ),

        // 动作
        h('div', { className: 'fqb-card' },
          h('h3', null, '动作'),
          h('div', { className: 'fqb-row', style: { gap: 8 } },
            h('button', { className: 'fqb-btn primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存设置'),
            h('button', { className: 'fqb-btn', onClick: testSay, disabled: busy }, '测试一句'),
            dirty ? h('span', { style: { fontSize: 12, color: '#f5a623' } }, '有未保存的改动') : null,
          ),
          note ? h('p', { className: 'fqb-note ' + (note.ok ? 'ok' : 'err') }, note.text) : null,
        ),
      )
    }

    // ========== 面板：自检 ==========
    function SelfcheckPanel({ api, tick }) {
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState(false)

      const run = useCallback(() => {
        setBusy(true)
        api.selfcheck().then((r) => setData(r)).catch((e) => setData({ ok: false, summary: String(e?.message ?? e), checks: [] }))
          .finally(() => setBusy(false))
      }, [tick])

      useEffect(() => { run() }, [])

      return h('div', null,
        h('div', { className: 'fqb-card' },
          h('div', { className: 'fqb-row' },
            h('h3', { style: { flex: 1, margin: 0 } }, '自检'),
            h('button', { className: 'fqb-btn', onClick: run, disabled: busy }, busy ? '检查中…' : '重新检查'),
          ),
          h('p', { className: 'fqb-hint', style: { marginTop: 8 } },
            '会真的去连 OneBot 和 fish，不是只看配置。',
          ),
          !data ? h('div', { className: 'fqb-empty' }, '检查中…') : null,
          data ? h('div', null,
            h('p', { className: 'fqb-note ' + (data.ok ? 'ok' : 'err'), style: { marginBottom: 12 } },
              data.ok ? '✓ 全部正常' : '⚠ ' + (data.summary || '有项目要注意'),
            ),
            (data.checks || []).map((c, i) => h('div', { key: i, className: 'fqb-chk' },
              h('span', { style: { marginTop: 3 } }, h(Dot, { on: c.ok })),
              h('div', { className: 'fqb-chk-body' },
                h('div', { className: 'fqb-chk-title' }, c.label),
                h('div', { className: 'fqb-chk-detail' }, c.detail),
                (!c.ok && c.fix) ? h('div', { className: 'fqb-chk-fix' }, '→ ' + c.fix) : null,
              ),
            )),
          ) : null,
        ),
      )
    }

    // ========== 面板：能力扩展 ==========
    function ExtendPanel({ api }) {
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState(null)
      /** 状态页数据：用来显示语音识别当前走哪条路 */
      const [st, setSt] = useState(null)

      const load = useCallback(() => {
        api.extensions().then((r) => setData(r)).catch((e) => setNote({ ok: false, text: String(e?.message ?? e) }))
        api.state().then((r) => setSt(r)).catch(() => {})
      }, [])
      useEffect(() => { load() }, [])

      async function add(tool) {
        setBusy(true)
        setNote(null)
        try {
          const r = await api.allowTools([tool])
          if (r?.ok) {
            const added = r.added.join(', ') || '(已经在名单里)'
            // live=true = fish 已经当场换刀，不用重启
            setNote({
              ok: true,
              text: r.live
                ? `已放行 ${added}，当场生效（${r.applied} 个会话换了刀），不用重启。`
                : `已放行 ${added}，已存盘。没当场生效（${r.liveWhy || '未知原因'}），重启 DSH 后一定管用。`,
            })
            load()
          } else setNote({ ok: false, text: r?.error || '失败' })
        } catch (e) {
          setNote({ ok: false, text: String(e?.message ?? e) })
        } finally { setBusy(false) }
      }

      if (!data) return h('div', { className: 'fqb-empty' }, '探测中…')

      return h('div', null,
        h('div', { className: 'fqb-card' },
          h('h3', null, '能力扩展'),
          h('p', { className: 'fqb-hint' },
            '她原本只有 19 件自己的工具。这里把别的插件的工具放行给她——' +
            '等于「她自己不会，但你装了会的人，可以借她用」。',
          ),
          h('p', { className: 'fqb-hint' },
            '放行写进 fish 的 config.tools.allow，不改插件源码。放完当场生效，不用重启。',
          ),
          data.knownTools && data.knownTools.sure === false
            ? h('p', { className: 'fqb-hint' },
              '⚠ 没拿到宿主的工具名册，无法核对名字是否真的存在。放行后请在群里试一次。')
            : null,
        ),
        // 语音识别不在这里 —— 它不是「工具放行」，是宿主提供的一项服务。
        h('div', { className: 'fqb-card' },
          h('h3', null, '语音识别转文字'),
          h('p', { className: 'fqb-hint' },
            '⚠ 语音转文字不在上面那张表里——它不是一个能被放行的工具，' +
            '而是宿主提供的一项服务（DSH 设置 → 语音输入）。桥会自动接上，不用在这里放行。'),
          st && st.asr
            ? h('div', { className: 'fqb-row' },
                h(Badge, { on: st.asr.configured, warn: !st.asr.configured },
                  st.asr.via === 'host' ? '已接上'
                    : st.asr.via === 'api' ? '走 API'
                      : st.asr.via === 'command' ? '走本地命令' : '没配'),
                h('span', { style: { flex: 1, fontSize: 12, opacity: .6 } },
                  st.asr.via === 'host'
                    ? '用宿主的识别器（本地模型，不外传音频）'
                    : st.asr.via === 'api'
                      ? '用你在「设置 → 媒体」里填的 API Key'
                      : st.asr.via === 'command'
                        ? '用你填的本地转写命令'
                        : '什么都没配，语音只会变成 [语音] 占位'),
              )
            : null,
          st && st.asr && st.asr.providers && st.asr.providers.length
            ? h('div', { style: { marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' } },
                st.asr.providers.map((pv) => h('span', {
                  key: pv.id,
                  className: 'fqb-code',
                  style: { opacity: pv.ready ? 1 : .45 },
                }, pv.id + (pv.ready ? ' ✓' : '（待唤醒）'))))
            : null,
          h('p', { className: 'fqb-hint', style: { margin: '6px 0 0', fontSize: 11.5 } },
            '识别不了时也不丢消息：正文会留一句「有人发了语音」，她至少知道你来过。'),
        ),
        // 贴吧素材模块：上面那张表里有一项「自己翻贴吧」，但完整设置在「设置」页
        st && st.modules && st.modules['tieba-materials']
          ? h('div', { className: 'fqb-card' },
              h('h3', null, '贴吧素材模块'),
              h('p', { className: 'fqb-hint' },
                '把你在贴吧刷到的帖子，按「带出处、带原话」的方式递给她，由她自己判断认不认。' +
                '下面那张表里的「自己翻贴吧」是其中一环（让她能自己去翻）；' +
                '读哪些吧、什么时候递、递给她的话怎么写，都在「设置」页的「模块 · 贴吧素材」里。'),
              h('div', { className: 'fqb-row' },
                h(Badge, { on: st.modules['tieba-materials'].diag?.available, warn: !st.modules['tieba-materials'].diag?.available },
                  st.modules['tieba-materials'].diag?.available ? '已连上' : '没连上'),
                h(Badge, { on: st.modules['tieba-materials'].enabled, warn: !st.modules['tieba-materials'].enabled },
                  st.modules['tieba-materials'].enabled ? '已启用' : '未启用'),
                h('span', { style: { flex: 1, fontSize: 12, opacity: .6 } },
                  st.modules['tieba-materials'].diag?.available
                    ? `接着 ${st.modules['tieba-materials'].bars?.length || 0} 个吧`
                    : (st.modules['tieba-materials'].diag?.reason || '刷贴吧插件不在位')),
              ),
            )
          : null,
        (data.extensions || []).map((e) => h('div', { key: e.id, className: 'fqb-card' },
          h('div', { className: 'fqb-row' },
            h(Badge, { on: e.already, warn: !e.installed }, e.label),
            h('span', { style: { flex: 1, fontSize: 12, opacity: .6 } },
              e.total > 1 ? `放行 ${e.allowedCount}/${e.total} 个工具` : e.tools.join(', ')),
            e.already
              ? h('span', { className: 'fqb-note ok', style: { margin: 0 } }, '已放行')
              : e.installed
                ? h('button', { className: 'fqb-btn primary', onClick: () => add(e.tools), disabled: busy }, '放行给她')
                : h('span', { className: 'fqb-note err', style: { margin: 0 } }, '没装'),
          ),
          h('p', { className: 'fqb-hint', style: { margin: '6px 0 4px' } }, e.why),
          h('p', { className: 'fqb-hint', style: { margin: 0, fontSize: 11.5 } },
            '来源：' + e.plugin + (e.risk ? '　·　注意：' + e.risk : ''),
          ),
          e.total > 1 ? h('div', { style: { marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' } },
            e.tools.map((t) => h('span', {
              key: t,
              className: 'fqb-code',
              style: { opacity: (data.fishAllow || []).includes(t) ? 1 : .45 },
            }, t)),
          ) : null,
          // 名册里没有的名字：放行也会被 fish 静默剔除 → 当场说出来
          (e.unregistered && e.unregistered.length)
            ? h('p', { className: 'fqb-note err', style: { margin: '6px 0 0' } },
                '这台机器上没注册：' + e.unregistered.join('、') + '（放行了也用不了）')
            : null,
        )),
        note ? h('p', { className: 'fqb-note ' + (note.ok ? 'ok' : 'err') }, note.text) : null,
        h('div', { className: 'fqb-card' },
          h('h3', null, 'fish 当前放行的额外工具'),
          data.fishAllow && data.fishAllow.length
            ? h('div', { className: 'fqb-row' }, data.fishAllow.map((t) => h('span', { key: t, className: 'fqb-code' }, t)))
            : h('p', { className: 'fqb-hint', style: { margin: 0 } }, '（只有她自己的 19 件，没有额外放行）'),
        ),
      )
    }

    // ========== 主面板 ==========
    function Panel() {
      const api = React.useMemo(() => makeApi(), [])
      const [tab, setTab] = useState('overview')
      const [tick, setTick] = useState(0)

      // 每 5 秒刷新总览
      useEffect(() => {
        if (tab !== 'overview') return
        const t = setInterval(() => setTick((x) => x + 1), 5000)
        return () => clearInterval(t)
      }, [tab])

      const tabs = [
        ['overview', '总览'],
        ['settings', '设置'],
        ['extend', '能力扩展'],
        ['selfcheck', '自检'],
      ]

      // 强制重载 UI：清掉宿主给客户端脚本加的 immutable 缓存。
      // （那个缓存是「一年 + 内容哈希 URL」，宿主不重算 rev 时浏览器就一直用旧脚本。）
      function hardReload() {
        try {
          if (window.caches?.keys) {
            window.caches.keys().then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
          }
        } catch { /* ignore */ }
        try { sessionStorage.clear() } catch { /* ignore */ }
        location.reload(true)
      }

      return h('div', { className: 'fqb-wrap' },
        h('style', null, CSS),
        h('div', { className: 'fqb-tabs' },
          tabs.map(([k, label]) => h('button', {
            key: k,
            className: 'fqb-tab' + (tab === k ? ' on' : ''),
            onClick: () => setTab(k),
          }, label)),
          h('button', {
            className: 'fqb-tab',
            style: { marginLeft: 'auto', opacity: .5 },
            title: '清缓存并重载（宿主给客户端脚本加了 1 年 immutable 缓存，改了插件代码需要它）',
            onClick: hardReload,
          }, '↻ 重载'),
        ),
        tab === 'overview' ? h(OverviewPanel, { api, tick }) : null,
        tab === 'settings' ? h(SettingsPanel, { api, onSaved: () => setTick((x) => x + 1) }) : null,
        tab === 'extend' ? h(ExtendPanel, { api }) : null,
        tab === 'selfcheck' ? h(SelfcheckPanel, { api, tick }) : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 挂到设置页（settings.section）——和 fish 的设置页并列。
        //
        // ⚠ 两处必须和 dsh-fish 自己写法一致，否则面板整个不出现：
        //   ① 用 ctx.effect(...) 包住注册（宿主卸载插件时据此回收）
        //   ② slots.register 的第二个参数**直接传组件函数**，不要包成箭头函数
        //      （包成 () => h(Panel) 的话，宿主拿到的就不是组件类型）
        ctx.effect(
          () =>
            ctx.slots.inject(
              'settings.section',
              () =>
                ctx.slots.register(
                  { name: 'settings.section', id: 'dsh-fish-qq-tiebabridge', order: 60, label: () => 'QQ 接入 Fish' },
                  Panel,
                ),
              'dsh-fish-qq-tiebabridge: settings section',
            ),
          'dsh-fish-qq-tiebabridge: settings section',
        )
      },
    }
  },
})
