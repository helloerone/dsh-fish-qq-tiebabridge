# dsh-fish-qq-tiebabridge

把 QQ（OneBot v11）**和贴吧**接进 [`@ssamurias/dsh-fish`](https://github.com/mochi-fish/dsh-fish)，
**保留按 QQ 号认人的全部能力**，并让她能自己去贴吧翻帖子、读原话。

> 📄 **开发/维护请看 [docs/归档清单.md](docs/归档清单.md)**（先看这一页，30 秒知道现状）
> 与 [docs/桥接插件开发交接文档.md](docs/桥接插件开发交接文档.md)（会话总结、当前状态、踩坑记录、发版步骤）。
> 本 README 只讲**怎么装、怎么用、坏了怎么查**。

---

## 它解决什么问题

### 一、QQ 那半：让她分得清群里谁是谁

市面上的 QQ 插件（`dsh-onebot`、`dsh-qq-link`、`dsh-qfish`…）都是「把 QQ 消息塞进 DSH 会话」。
对普通 agent 够用，但对大肥鱼有一个致命问题：

**它们传不进 `speakerId`，所以她分不清群里谁是谁。**

大肥鱼的认人判据是 `who.id`（见作者文档 `docs/认人判据.md`）：

- 同一个 QQ 号，改了群名片、换了群 → **还是同一个人**（按 id 合并）
- 没给 id 只给名字 → 改名就被拆成两个人

而这个 id 只有 `dsh-fish` 的 `/say` 水路能带进去。它的作者在 `AGENTS.md` §7 明确定了案：

> **不要把任何 IM 协议、登录、收发塞进这个插件——桥是别人的独立进程**
> **所以桥应该只发 HTTP，完全不碰 DSH 进程与 instance.json**

这个插件就是那个「独立进程」（其实跑在 DSH 里，但**不碰任何会话**）。

### 二、贴吧那半：让她能自己去看外面

大肥鱼本来只能从你这里接收世界。这个插件给她加了一只眼睛：

- **她可以自己去翻贴吧**（`tieba_look` 工具），像她自己刷 B 站一样；
- 你也可以让它在后台安静地刷，刷到的帖子**按「带出处、带原话」的规矩**递给她；
- **但绝不改她的人设**——人设是她的时间线，塞外部语料是替换不是学习。

递进去的东西**带出处**，所以她分得清「这是贴吧上 somebody 说的」和「这是你说的」。
所有话术模板都能在设置页里改。

## 数据流

```
QQ 群 / 私聊
   ↓
[NapCat / SnowLuma]  (OneBot v11)
   ↓ HTTP POST 上报
dsh-fish-qq-tiebabridge  ← 本插件
   ├─ 解析 OneBot 事件
   ├─ 抽取 sender / 群号 / 消息段
   ├─ 映射成 fish 的字段（scene / speaker / speakerId / owner / channel）
   ↓ POST /say
[dsh-fish 的桥接投递口]
   ├─ 认人（who.id）、开群房（channels.json）、写事件流
   ↓ 返回 { herReply }
dsh-fish-qq-tiebabridge
   ↓ send_group_msg / send_private_msg
[NapCat / SnowLuma] → QQ
```

**一次 HTTP 往返就能拿到她的回复**——fish 的 `/say` 是同步返回 `herReply` 的。

---

## 安装

### 1. 装插件

```bash
dsh plugin --profile <你的 profile> add dsh-fish-qq-tiebabridge
```

装完在 DSH 里**重启一次**让它加载。

> 想从源码装（开发用）：
> ```bash
> dsh plugin --profile <你的 profile> add "link:<这个目录>"
> ```

### 2. 打开 fish 的桥接投递口

**设置 → 大肥鱼 →「桥接投递口」→ 端口**，填一个端口（默认关着），保存。

> ⚠ 端口不要用 1 号这类特权端口——Node 的 fetch 连不上那些。
> 装完打开设置页，点「**一键连接**」，端口会自动填好并做一次自检。

### 3. 一键连接

设置页 →「QQ 接入 Fish」→「**模块 · 贴吧素材**」或顶部工具条上的「一键连接」。
它会一次做完：

1. 找本机的 `dsh-tieba-dive`（贴吧插件），确认它的只读 MCP server 在
2. 找本机的 `@ssamurias/dsh-fish`，确认它在
3. 检查有没有装作者的官方 QQ 桥（`@mochi-fish/fish-bridge`）——**装了就让路**，
   消息通道交给它，我们只管素材那一半
4. 把 `tieba_look` 写进 fish 的工具白名单，**当场换刀**（不用重启 fish）
5. 跑一次真连接自检

每一步都会显示**成功 / 失败 + 失败原因 + 可点的补救动作**。

### 4. 填 QQ 号

设置页里填：

| 项 | 说明 |
| --- | --- |
| `ownerQQ` | ⚠ **必填**。你自己的 QQ 号。不填 = 群里所有人都是「群友」，她不会认你 |
| `selfQQ` | ⚠ **建议填**。机器人自己的 QQ。不填可能把她自己的话再转给她，形成循环 |
| `groups.allow` | **群白名单**。空 = 一个群都不接 |

### 5. 验证

```bash
curl http://127.0.0.1:17892/dsh-fish-qq/selfcheck
```

都该是绿的：配置文件、ownerQQ、selfQQ、OneBot 连接、fish 桥口、群白名单。

---

## OneBot 连接方式

**默认走 WebSocket**，因为 NapCat 默认只开 WS（3001），不用改它的配置。

```jsonc
{
  "onebotMode": "ws",
  "onebotWs": "ws://127.0.0.1:3001",
  "onebotWsToken": ""      // 来自 NapCat 的 onebot11_<QQ>.json
}
```

NapCat 的 token 在 `NAPCAT/napcat/config/onebot11_<你的QQ号>.json` 的
`network.websocketServers[].token`。

如果要用 HTTP 上报（需要 NapCat 开 `httpServers`）：

```json
{ "onebotMode": "http", "listenPort": 17892 }
```

再把 NapCat 的上报地址指到 `http://127.0.0.1:17892/dsh-fish-qq/onebot`。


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
| `ownerQQ` | 空 | ⚠ **必填**。你自己的 QQ 号。不填 = 群里所有人都是「群友」，她不会认你 |
| `selfQQ` | 空 | ⚠ **建议填**。机器人自己的 QQ。不填可能把她自己的话再转给她，形成循环 |
| `listenPort` | `17892` | 接 OneBot 上报的端口 |
| `fishPort` | `17891` | fish 桥接投递口的端口（要和 fish 设置页一致） |
| `onebotApi` | `http://127.0.0.1:3000` | NapCat / SnowLuma 的 HTTP API 地址 |
| `onebotToken` | 空 | 有的实现要鉴权 |
| `groups.allow` | `[]` | **群白名单**。空 = 一个群都不接 |
| `groups.requireAt` | `true` | 群里必须 @ 她 |
| `groups.listenAfter` | `5` | 被 @ 之后接着听几条（0 = 关） |
| `groups.listenSeconds` | `120` | 接听窗口最多多少秒 |
| `private.room` | `channel` | 私聊：`channel` 每人一间 / `house` 并进书房 |
| `behavior.maxReplyChars` | `1500` | 回复超过这个字数就分段发 |
| `media.image` | `true` | 图片转发（开箱可用） |
| `media.speechToText` | 空 | 语音转写命令模板，含 `{file}`。空 = 只记 `[语音]` |
| `media.ffmpegPath` | 空 | 视频抽帧用的 ffmpeg，留空用 PATH 里的 |
| `media.videoFrameAt` | `1` | 抽第几秒的帧 |

**媒体处理的完整说明见 [docs/媒体处理.md](docs/媒体处理.md)**

### 必填项只有两个

**`ownerQQ`** 和 **`selfQQ`**。这两个不填，功能能跑，但认人会是错的：

- `ownerQQ` 没填 → 你在群里说话被当成群友，她「不认识你」
- `selfQQ` 没填 → 她回的话可能被 OneBot 再上报回来，**无限循环**

`selfQQ` 可以自动探测：

```bash
curl -X POST http://127.0.0.1:17892/dsh-fish-qq/detect-self
```

---

## HTTP 接口

| 路径 | 方法 | 作用 |
| --- | --- | --- |
| `/dsh-fish-qq/health` | GET | 探活，不需要任何校验 |
| `/dsh-fish-qq/onebot` | POST | **OneBot 上报入口** |
| `/dsh-fish-qq/state` | GET | 运行状态、统计、最近处理记录 |
| `/dsh-fish-qq/selfcheck` | GET | 自检（会真的去连 fish 和 OneBot） |
| `/dsh-fish-qq/config` | GET/POST | 读 / 改配置 |
| `/dsh-fish-qq/detect-self` | POST | 从 OneBot 取 `selfQQ` |
| `/dsh-fish-qq/test-say` | POST | 直接给 fish 发一句测试 |

---

## 排障

### 她不回话

按顺序查：

1. `curl http://127.0.0.1:17892/dsh-fish-qq/selfcheck` —— 一眼看出哪一环断了
2. `curl http://127.0.0.1:17892/dsh-fish-qq/state` —— 看 `recent` 里最近为什么没转
3. 看日志：`%USERPROFILE%\.dsh\fish-qq-bridge\logs\fish-qq-bridge.log`

### 常见现象

| 现象 | 原因 | 怎么办 |
| --- | --- | --- |
| `skipped: 自己发的` | `selfQQ` 配对了，挡住了她自己 | 正常，防循环 |
| `skipped: 群白名单为空` | 没配群 | 在 `groups.allow` 里加群号 |
| `skipped: 群里没有 @ 她` | `requireAt` 开着 | @ 她，或关掉 `requireAt` |
| `say-fail` | fish 桥口没开 / 端口不对 | 去 fish 设置页开「桥接投递口」 |
| `skipped: 总开关关着` | `enabled: false` | 打开总开关 |

### UI 面板报错 / 显示 (未配)

**先跑这一条，10 秒定位**：

```powershell
# 宿主端口（Web GUI 那个，运行时上下文里有）
curl http://127.0.0.1:<宿主端口>/dsh-fish-qq/health    # 404 = 走错端口了
curl http://127.0.0.1:17892/dsh-fish-qq/health           # 200 = 后端是好的
```

- **宿主口 404** → 插件没把路由挂到宿主 webServer 上 → 重启 DSH 让插件重新注册，
  再看日志有没有「管理口已挂到宿主（同源）」这行。
- **宿主口 200 但面板还是报错** → 浏览器拿着旧脚本 → 点面板上的「↻ 重载」或刷新页面。
- 详细说明（含同源/CORS 的坑）见
  [docs/桥接插件开发交接文档.md](docs/桥接插件开发交接文档.md) 的「本轮会话总结 → 本轮最大发现」。

### 端口被占

改 `listenPort`，然后同步改 OneBot 的上报地址。

---

## 安全设计

- **默认全关**：`enabled: false`、`groups.allow: []`
- **只绑 `127.0.0.1`**
- **拒绝浏览器**：带 `Origin` 头的一律 403（防止随便一个网页 fetch 到这个端口、以你的名义说话）
- **校验 Host 头**（挡 DNS rebinding）
- **QQ 号打码**：日志和 `/state` 里只留前 2 后 2 位

---

## 已知边界

1. **`ownerQQ` 填错会污染记忆** —— 别人的话会被记成你说的。这是最危险的一个配置项。
2. **OneBot 实现差异** —— NapCat 和 SnowLuma 的 API 路径基本一致，但个别动作名可能不同，没实测过所有组合。
3. **图片只记占位** —— 目前是 `[图片]` 文字，没有真正把图片转给 fish（fish 的 `image` 字段要 base64，需要额外下载转码）。
4. **不处理语音/视频** —— 记成 `[语音]` / `[视频]`。
5. **转发是同步的** —— 一次上报会阻塞到她回完话（约 10 秒）。如果 OneBot 那边的上报超时设得比这短，它会重试，可能重复。建议把 OneBot 的上报超时设到 60 秒以上。
6. **`fish-sessionless` 未采用** —— 作者官方的跨群架构还在 v0.2.0 早期，认人模块（`bridge/`）尚未公开。

---

## 开发

```
fish-qq-bridge/
├── src/
│   ├── index.js           插件入口
│   ├── core/              基础设施
│   │   ├── config.js      配置读写（每次现读盘）
│   │   ├── log.js         日志（滚动、分级）
│   │   ├── http.js        HTTP 工具（读 body、浏览器闸）
│   │   └── listen.js      「接着听」窗口
│   ├── onebot/
│   │   ├── events.js      OneBot 事件解析
│   │   └── api.js         调 OneBot API
│   └── fish/
│       ├── fields.js      ⚠ 字段映射（认人全押在这）
│       └── say.js         调 fish /say
├── tests/
│   ├── run.mjs            总入口
│   ├── unit.mjs           纯函数单测（40 项）
│   └── smoke.mjs          端到端冒烟（14 项，假 fish + 假 OneBot）
├── docs/
│   ├── design/            设计文档
│   └── notes/             过程记录
└── cordis.patch.yml
```

跑测试：

```bash
node tests/run.mjs
```

**重点是 `src/fish/fields.js`** —— 认人对不对全看这个文件。改它之前先看 `docs/design/架构设计.md` 的第四节。
