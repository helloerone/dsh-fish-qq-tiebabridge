# dsh-fish-qq-tiebabridge

> 让 [`@ssamurias/dsh-fish`](https://github.com/mochi-fish/dsh-fish) 养的那条鱼，
> **接得上 QQ，也接得上贴吧**。
>
> - QQ 那半：保留按 QQ 号认人的全部能力（群房、`speakerId`、`owner` 判定）。
> - 贴吧那半：给她一只自己的眼睛，让她能自己去翻帖子、读原话。

---

## 一句话

市面上的 QQ 插件都是「把消息塞进 DSH 会话」，传不进 `speakerId`，**她分不清群里谁是谁**。
这个插件走 `dsh-fish` 的 `/say` 水路，把 `speakerId` 原样带进去；
顺带给她加了一只看贴吧的眼睛，递进去的东西**带出处、带原话**，由她自己判断认不认。

---

## 装它需要什么

| 东西 | 为什么 | 没有会怎样 |
| --- | --- | --- |
| `@ssamurias/dsh-fish` | 她那条鱼 | 一键连接会告诉你没装 |
| OneBot v11 实现（NapCat / Lagrange / SnowLuma…） | QQ 那头 | QQ 那半不工作，贴吧那半照常 |
| `dsh-tieba-dive` | 贴吧那半的只读 MCP server | 贴吧那半不工作，QQ 那半照常 |

**装好后在设置页点「一键连接」**，它会一次检查完，缺什么给什么补救。

---

## 三个它不做的事

1. **不改她的人设。**
   人设（`~/.dsh-fish/home/她的身份.md`）是她的**时间线**——
   往里塞外部语料是**替换**，不是学习。递进去的东西只出现在当轮正文里，
   她读完就散；她要不要变成那样，是她自己长出来的，不是我们塞的。

2. **不代她下判断。**
   贴吧是别人的话，级别是「观点」（契约里 `kind: 'opinion'`），
   最多到 2 级。她可以不同意，也可以当没看见。

3. **不碰你的账号。**
   只读。不发回帖、不发帖、不签到、不改 BDUSS。

---

## 一键连接做了什么

点一下，它按顺序做这些，**每一步都显示成功/失败 + 失败原因 + 怎么补**：

| 步骤 | 检查什么 | 不通的话 |
| --- | --- | --- |
| 大肥鱼 | 装了没、在哪 | 给你市场链接 |
| QQ 消息通道 | **有没有别的桥在管** | 检测到就**让路**（见下） |
| 刷贴吧插件 | MCP server 在不在 | 给你市场链接 |
| 工具放行 | `tieba_look` 在白名单没 | **自动放行 + 当场换刀**（不用重启她） |
| 工具注册 | 宿主认不认这个名字 | 提示重启 DSH |
| 她的状态库 | `~/.dsh-fish` 建了没 | 可选项，第一次用还没建 |

**它只改自己的东西**：往 fish 的 `tools.allow` 里放行 `tieba_look`。
**不替你装插件**（装东西的后果不该由插件承担）、不改 fish 的其它配置、
不碰你填的 BDUSS、不碰 OneBot 那边。

---

## 让路：作者的官方 QQ 桥

作者的官方桥是 [`@mochi-fish/fish-bridge`](https://www.npmjs.com/package/@mochi-fish/fish-bridge)。
它管「消息怎么送进来、她的话怎么发出去」；我们管另一半「让她能自己去看外部世界」。

**同一台机器上跑两个 QQ 桥会抢端口、抢认人。** 所以：

> 检测到官方桥（`@mochi-fish/fish-bridge`）或社区桥（`dsh-qq-link`），
> **消息通道交给它**，我们只保留素材那一半，并在设置页里说清楚现在是谁在管。

不偷偷抢，也不装作没有。

---

## 贴吧那半：她怎么用

### 她自己翻（推荐）

她有一个工具 `tieba_look`，能自己去贴吧看：

```js
tieba_look({ what: 'home' })                  // 你关注/配置的吧里现在在聊什么
tieba_look({ what: 'search', keyword: '某个词' })
tieba_look({ what: 'thread', tid: '1234567890' })  // 读某个帖子
tieba_look({ what: 'picked' })                // 今天后台刷到了什么
```

用法跟 fish 自己刷 B 站（`bili_look`）一样。

### 你递给她

- **后台安静刷**：只取数、只记账，**不叫醒她、不塞正文**（照 fish 的 `quietBrowse`）。
  刷到的进一个池子，她被叫住时从池子里挑一条递给她。
- **递的规矩**：带出处、带原话。**原话一个字都不改**（契约的硬要求）——
  能被引用的东西才能被拿去核对。
- **一天递几次**、**读哪些吧**、**递给她的话怎么写**，都能在设置页改。

### 模板能改什么

| 模板 | 管什么 | 占位符 |
| --- | --- | --- |
| 递素材时的交代 | 这段话开头怎么写 | `{source}` `{count}` |
| 后台刷完的便条 | 「今天刷到了 N 条」那句 | `{count}` `{source}` `{bars}` |
| 她自己调工具时的交代 | 她调工具看到的那行字 | `{source}` `{bars}` |
| 每条原话怎么排 | 每条原话怎么排版 | `{text}` `{meta}` |

**留空 = 不要那一段。**

---

## 安装

```bash
dsh plugin --profile <你的 profile> add dsh-fish-qq-tiebabridge
```

装完重启一次 DSH，然后打开设置页 →「QQ 接入 Fish」→ 点「一键连接」。

从源码装（开发用）：

```bash
dsh plugin --profile <你的 profile> add "link:<这个目录>"
```

---

## 配置

配置文件：`%USERPROFILE%\.dsh\fish-qq-bridge-config.json`

也可以走 HTTP 改（不用重启）：

```bash
curl -X POST http://127.0.0.1:17892/dsh-fish-qq/config \
  -H "content-type: application/json" \
  -d '{"enabled": true, "ownerQQ": "你的QQ号"}'
```

| 项 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | **总开关**，关着一个字都不转 |
| `ownerQQ` | 空 | ⚠ **必填**。你自己的 QQ 号。不填 = 群里所有人都是「群友」 |
| `selfQQ` | 空 | ⚠ **建议填**。机器人自己的 QQ（设置页有「自动探测」） |
| `listenPort` | `17892` | 接 OneBot 上报的端口 |
| `fishPort` | `17891` | fish 桥接投递口的端口（要和 fish 设置页一致） |
| `onebotWs` | `ws://127.0.0.1:3001` | OneBot v11 正向 WS |
| `groups.allow` | `[]` | **群白名单**。空 = 一个群都不接 |
| `groups.requireAt` | `true` | 群里必须 @ 她 |
| `groups.keywords` | `[]` | 唤醒词。命中就不用 @（全半角都行、AI/ai 不分大小写） |
| `tieba.enabled` | `false` | 贴吧那半的总开关 |
| `tieba.bars` | `[]` | 读哪些吧 |
| `tieba.sourceLabel` | `贴吧` | 递给她时怎么称呼这个来源 |
| `tieba.cadence` | `daily` | `daily` = 每天第一次 / `every` = 每次 |
| `tieba.limit` | `1` | 每次递几条 |
| `tieba.autoBrowse` | `false` | 开主动刷 |
| `tieba.browsePerDay` | `2` | 一天刷几趟 |
| `tieba.browsePerRound` | `2` | 每趟刷几个帖子 |
| `tieba.browseGapMin` | `30` | 两趟至少隔几分钟 |
| `tieba.digest` | `true` | 带一句「今天刷到了 N 条」 |
| `tieba.templates.*` | 见上 | 四个模板 |

---

## 坏了怎么查

```bash
curl http://127.0.0.1:17892/dsh-fish-qq/selfcheck   # 六项自检
curl http://127.0.0.1:17892/dsh-fish-qq/state        # 完整状态
```

日志：`%USERPROFILE%\.dsh\fish-qq-bridge\logs\fish-qq-bridge.log`

常见问题：

| 症状 | 多半是 |
| --- | --- |
| 她在群里不认我 | `ownerQQ` 没填 / 填错 |
| 群里的消息她不理 | `groups.allow` 是空的 / 群里必须 @ 她 |
| 贴吧那半没反应 | `dsh-tieba-dive` 没装，或它自己的 BDUSS 没填 |
| 工具调不动 | 白名单没放行 → 点「一键连接」 |
| 官方桥和这个插件打架 | 官方桥在管消息通道 → 把这个插件的 QQ 那半关掉，只留素材 |

---

## 边界（作者定的，我们照做）

- **不改她的人设**（`~/.dsh-fish/home/她的身份.md` 是她的时间线，不是插件的草稿纸）。
- **不写 `config.json` 的人格相关键、不碰 `state.json`**。
- **只读自己的数据目录**和 `~/.dsh-fish`；自己的状态放插件自己的目录。
- **不自己起长期进程**；要定时就用宿主已有的调度。
- **不外发她说过的话**、不发日记、不发事件流。
- **不 eval 外部文本**，不把网页内容当代码跑。

---

## 链接

- 她本体：[`@ssamurias/dsh-fish`](https://github.com/mochi-fish/dsh-fish)
  - 作者写的[第三方插件约定](https://github.com/mochi-fish/dsh-fish/blob/main/docs/插件约定.md) —— 本插件照它做
  - 作者写的[素材契约](https://github.com/mochi-fish/dsh-fish/blob/main/docs/素材契约.md) —— 贴吧素材按它返回
- 刷贴吧插件：[`dsh-tieba-dive`](https://www.npmjs.com/package/dsh-tieba-dive)
- 官方 QQ 桥：[`@mochi-fish/fish-bridge`](https://www.npmjs.com/package/@mochi-fish/fish-bridge)
- 本仓库：<https://github.com/helloerone/dsh-fish-qq-tiebabridge>

## 许可证

MIT
