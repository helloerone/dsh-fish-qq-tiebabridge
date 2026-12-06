# Issue 文本（可直接复制给作者）

> 用法：开 <https://github.com/mochi-fish/dsh-fish/issues> → New issue → 粘贴下面那段。
> 标题建议：`第三方插件：dsh-fish-qq-tiebabridge（QQ 桥 + 贴吧素材）`

---

## 标题

第三方插件：dsh-fish-qq-tiebabridge（QQ 桥 + 让她自己看贴吧）

## 正文

你好，按 `docs/插件约定.md` §7 的流程来投一个第三方插件。

**仓库**：<https://github.com/helloerone/dsh-fish-qq-tiebabridge>
**npm**：`dsh-fish-qq-tiebabridge`（0.7.0）
**注册的工具名**：`tieba_look`（一个，别的插件用同名的先说一声，我改名）

### 一句话

把 QQ（OneBot v11）接进 dsh-fish，**保留按 QQ 号认人的全部能力**（群房、`speakerId`、`owner` 判定）；
并给她加了一只看贴吧的眼睛 —— 她能自己去翻帖子，读到的帖子按你的素材契约递给她，带出处、带原话。

### 为什么值得占一个工具名

市面上的 QQ 插件都是「把消息塞进 DSH 会话」，**传不进 `speakerId`**，她分不清群里谁是谁。
`dsh-fish` 的认人判据是 `who.id`（见 `docs/认人判据.md`），而这个 id 只有 `/say` 水路能带进去 ——
所以这插件走 `POST /say`，不碰会话、不碰 `instance.json`（照 AGENTS.md §7 的「桥是别人的独立进程」）。

`tieba_look` 是**她自己去翻**用的（用法同你插件里的 `bili_look`：`home` / `search` / `thread` / `picked`）。
后台还有一套安静的自动刷：只取数、只记账，不叫醒她、不塞正文 —— 照你 `lib/scheduler.js` 里 `quietBrowse` 的路子。

### 按你的约定自查

1. **注册的工具名**：`tieba_look` 一个。功能对得上，不抢通用词。
2. **install 脚本**：`package.json` 里没有 `preinstall` / `install` / `postinstall`。
3. **`engines.dsh`**：`">=0.2.0-rc.1 <0.3.0-0"` —— 和你主包同一条线。
4. **读 `~/.dsh-fish` 吗**：只读，而且只读两个地方 ——
   - `~/.dsh-fish/config.json` 的 `tools.allow`（为了把 `tieba_look` 放行给你；写回也只改这一个键）
   - `~/.dsh-fish/home` 目录（**只判断路径，不读内容**）

   别的什么都不碰。不写 `events.jsonl`、不写 `state.json`、不碰 `她的身份.md`、
   不写 `config.json` 的人格相关键。自己的状态放在插件自己的目录。

### 素材契约

`tieba_look` 按 `docs/素材契约.md` 返回（`source: 'tieba'`、`kind: 'opinion'`、
`quotes[].text` **原话一个字不改**）。

⚠ 一个要说明的点：**第三方工具目前没有调用点进契约** ——
我扫过 `lib/sources.js` 的 `sourceMaterial()`，全仓库零调用点，登记也只是登记。
所以现在递给她的是**渲染好的正文段落**（带出处链接 + 原话），不是结构化素材。
如果哪天有调用点了，这个插件的返回形状已经是对好的，改一下接线就能用。

### 让路

检测到你的官方 QQ 桥（`@mochi-fish/fish-bridge`）或社区桥（`dsh-qq-link`）时，
这插件的**消息通道让给它们**，自己只做素材那一半 —— 不会抢端口、不会抢认人。
设置页里有「一键连接」，装完点一下，会一次告诉你缺什么、谁在管什么。

### 不做什么

- 不改她的人设（`~/.dsh-fish/home/她的身份.md` 是她的时间线，塞外部语料是替换不是学习）
- 不提供任何人格/好感度/人设输入框
- 不注册会改她人格或身份的工具
- 不碰她的事件流、日记、`state.json`

### 给使用者的说明

`README.zh-CN.md`（详情页按界面语言优先读它）里有安装、配置、一键连接、排障。
中文为主，英文 README 也在。

如果你愿意把它列进 README 那一节（§9 说的「代码留在对方那儿，我们只挂链接」），
仓库和包名都在上面了。谢谢。

---

## 附：给你的操作提示（不用贴进 Issue）

- 开 Issue：<https://github.com/mochi-fish/dsh-fish/issues/new>
- 作者会「装一遍、跑一遍它的测试、读一遍它注册的工具」→ **你的仓库要能 clone 就能跑**：
  `git clone` → `npm install`（无依赖）→ `npm test`（294 项）→ 全绿 ✅
- 短名单在 `README.md` 的哪一节，§7 说了，链接挂上就行
