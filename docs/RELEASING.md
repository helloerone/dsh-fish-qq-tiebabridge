# 发版流程

> 一句话：**第一个版本手动发（要 2FA），之后全自动（OIDC，零 token）。**

---

## 为什么这么绕

npm 的规则（2026 年起）：

| 规则 | 影响 |
| --- | --- |
| bypass-2FA 的 token **不能直接发包** | 老办法（token + `npm publish`）要账号开 2FA |
| OIDC **不能发第一个版本** | 新办法（trusted publishing）得包先存在 |
| 新建的 trusted publisher 配置 **48 小时不用就过期** | 配置完要尽快发一次 |

所以流程是：**手动 bootstrap 一次 → 配 trusted publisher → 以后打 tag 就自动发。**

---

## 第一次（一次性）

### ① 先把包发上去（手动，要 2FA）

在**浏览器**里操作最省事，不用跟 CLI 的 2FA 弹窗较劲：

```bash
npm pack
```

得到 `dsh-fish-qq-tiebabridge-0.7.0.tgz`，然后：

- <https://www.npmjs.com/package/create> → 先创建包名 `dsh-fish-qq-tiebabridge`（占住名字）
- <https://www.npmjs.com/package/dsh-fish-qq-tiebabridge> → 上传 `.tgz`

> ⚠ 若你的账号**没开 2FA**，CLI 发包会 403。
> 那就先开：<https://www.npmjs.com/settings> → Two-factor authentication → Enable。
> 需要一个验证器 App（Google/Microsoft Authenticator、1Password、Authy 都行）。

**或者**在 CLI 里发（有 2FA 时）：

```powershell
& 'C:\Program Files\nodejs\npm.cmd' publish --access public --otp 123456
```

（`123456` = 验证器里当前的 6 位码）

### ② 配 Trusted Publisher

<https://www.npmjs.com/package/dsh-fish-qq-tiebabridge/access>

| 字段 | 填 |
| --- | --- |
| Provider | **GitHub Actions** |
| Organization/user | `helloerone` |
| Repository | `dsh-fish-qq-tiebabridge` |
| Workflow filename | `publish.yml` |
| Environment | 留空 |

> ⚠ **配完 48 小时内要发一次** —— npm 会把没被验证过的配置过期。

### ③ 打 tag 触发第一次 CI 发布

```bash
git tag v0.7.0
git push origin v0.7.0
```

GitHub Actions 会跑 `publish.yml` → `npm publish --provenance`（带供应链证明）。

**看跑没跑成**：<https://github.com/helloerone/dsh-fish-qq-tiebabridge/actions>

---

## 以后（每次发新版本）

```bash
# 1. 改 package.json 的 version
# 2. 提交 + 推
git commit -am "release: v0.8.0"
git push

# 3. 打 tag —— 这一步就触发自动发布
git tag v0.8.0
git push origin v0.8.0
```

**完了。** 不用 token、不用 OTP、不用登 npm。

> ⚠ npm **不允许重发同一个版本号**。版本号重复了只能升号。

---

## 校验发布成功

```bash
npm view dsh-fish-qq-tiebabridge version     # 应该显示新版本号
npm view dsh-fish-qq-tiebabridge dist-tags   # latest 指向新版本
```

市场里搜 `dsh-fish` 应该能搜到这个插件（npm 索引刷新要几分钟到半小时）。

---

## 出错了怎么办

| 报错 | 原因 | 怎么办 |
| --- | --- | --- |
| `ENEEDAUTH` | 没登录 / token 位置不对 | npm 只认 `npm_config_//registry.npmjs.org/:_authToken` 环境变量，或 `~/.npmrc` |
| `E403 ... requires ... 2FA` | 账号没开 2FA | 去 <https://www.npmjs.com/settings> 开 |
| `E403 ... 2fa-bypass ... deprecated` | 用了 bypass-2FA token 直接发 | 走 OIDC（本文档的正式流程） |
| `EOTP` | 要一次性验证码 | 加 `--otp 123456`，或用 recovery code |
| `EPUBLISHCONFLICT` | 版本号重复 | 升 `package.json` 的 version |
| CI 跑完但包没上去 | trusted publisher 配置过期（48h） | 删掉重配，然后 48 小时内发一次 |
| CI 报 `id-token` 权限 | workflow 缺 `permissions` | 确认 `publish.yml` 里有 `id-token: write` |

---

## 手动发包（不走 CI）的备用命令

```powershell
# 打包自检（看包里有什么）
& 'C:\Program Files\nodejs\npm.cmd' pack --dry-run

# 发（有 2FA 时加 --otp）
& 'C:\Program Files\nodejs\npm.cmd' publish --access public --otp 123456
```

或者用插件自带的脚本（它会检查登录、包名、内容干不干净）：

```powershell
.\publish.ps1 -Yes
```

---

## 别把 token 放进仓库

- `~/.npmrc` 在用户家目录，**不在仓库里** ✅
- workflow 里**不设任何 secret** ✅（OIDC 的意义就是不用 token）
- 万一 token 泄露了：<https://www.npmjs.com/settings/access-tokens> 删掉重建
