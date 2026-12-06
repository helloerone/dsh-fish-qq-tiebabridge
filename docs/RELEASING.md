# 发版流程（手动）

> 一句话：**每次发版三步 —— 改版本号 → 打包上传 → 打 tag**。
>
> 不用 token、不用 OIDC、不用 CI。npm 的 2FA 在浏览器里点一下就行。

---

## 为什么是手动

npm 2026-08 起收紧了自动发布：

| 方式 | 现状 |
| --- | --- |
| bypass-2FA token 直接发 | 2027-01 起全面禁掉 |
| Trusted Publishing（OIDC） | 能用，但要求配 `workflow` 文件 + **48 小时内必须发一次**（否则配置过期） |

**48 小时那个规则对"想起来才发个版"的节奏太要命** —— 所以干脆手动。

而且手动这条路本身已经通了（v0.7.0 就是这么发的）：npm 12 给新账号不再发 TOTP 的 6 位码，
`npm stage publish` 正好是给这种情况设计的 —— **先把包递上去，2FA 验证延后到浏览器里点一下**。

---

## 发一个新版本

### ① 改版本号

`package.json` 的 `version`：

```json
"version": "0.8.0"
```

> ⚠ npm **不允许重发同一个版本号**。版本号重复只能升号。

### ② 发到 npm

```powershell
cd C:\Users\98342\Documents\deepseek-harness\default-workspace\fish-qq-bridge

# 先看包里有什么（31 个文件、只有 src/client/README/LICENSE）
& 'C:\Program Files\nodejs\npm.cmd' pack --dry-run

# 暂存（不需要 6 位码）
& 'C:\Program Files\nodejs\npm.cmd' stage publish --access public
```

它会输出：

```
+ dsh-fish-qq-tiebabridge@0.8.0 (staged with id <stage-id>)
```

### ③ 批准（浏览器里点一下）

```powershell
& 'C:\Program Files\nodejs\npm.cmd' stage approve <stage-id>
```

**它会打印一个链接**（在你自己的终端里是真链接）：

```
https://www.npmjs.com/auth/cli/<一长串>
```

**点它 → 浏览器里用 Passkey / 验证器 / GitHub 登录 → 回到终端再跑一次 `stage approve`。**

> 如果你的账号有 6 位码，也可以一步到位：
> ```powershell
> & 'C:\Program Files\nodejs\npm.cmd' publish --access public --otp 123456
> ```

**或者走浏览器发包**（`npm pack` → 网页上传 `.tgz`）。

---

## ④ 打 tag（可选，但建议）

```powershell
git tag v0.8.0
git push origin v0.8.0
```

**tag 和 npm 上的版本号要对得上**（`v0.8.0` ↔ `0.8.0`）——
这样别人从 GitHub Releases 能找到对应的那一版。

---

## ⑤ 核发布成功

```bash
npm view dsh-fish-qq-tiebabridge version     # 应该显示新版本号
npm view dsh-fish-qq-tiebabridge dist-tags   # latest 指向新版本
```

市场里搜 `dsh-fish` 应该能搜到这个插件（npm 索引刷新要几分钟到半小时）。

---

## 出错了怎么办

| 报错 | 原因 | 怎么办 |
| --- | --- | --- |
| `ENEEDAUTH` | 没登录 | `npm login --auth-type=web --registry https://registry.npmjs.org/` |
| `E403 ... requires ... 2FA` | 账号没开 2FA | <https://www.npmjs.com/settings> → Two-factor authentication → Enable |
| `EOTP` | 要一次性验证码 | 用 `npm stage publish` + 浏览器链接（**别用 recovery code 当 `--otp`** —— npm 会当成账号被盗的信号，可能封号） |
| `EPUBLISHCONFLICT` | 版本号重复 | 升 `package.json` 的 version |
| `E401` | token 失效 | `npm login --auth-type=web` 重新登录 |

---

## 别把 token 放进仓库

- `~/.npmrc` 在用户家目录，**不在仓库里** ✅
- 仓库里**没有任何 secret** ✅
- 万一 token 泄露了：<https://www.npmjs.com/settings/access-tokens> 删掉重建

---

## 依赖版本要求

| | 最低 | 现在用的 | 为什么 |
| --- | --- | --- | --- |
| Node | 22.14.0+ | 26.14.0 | npm 12 的 Passkey 流程要 24.15+ |
| npm | 11.5.1+ | **12.2.3** | `stage` / `trust` 命令要 npm 12 |

**npm 12 才能用 `npm stage publish`** —— 这条路是绕开「没有 6 位码」的关键。
