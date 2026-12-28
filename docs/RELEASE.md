# GitHub 自动发布

日常分支推送和 PR 仅在 Ubuntu 24.04 上运行 TypeScript 类型检查、单测和 lint。推送版本标签后，Release 工作流会校验版本，在四个目标平台上运行同一套检查，再构建安装包、汇总校验和并发布。本机 `npm run build` 或 `npm run package` 不上传产物。

## 触发

公开源码仓库默认使用自己的 `GITHUB_TOKEN`，把安装包和应用内更新清单发布到同一 GitHub Release。也可以指定独立的公开更新仓库。私有源码仓库未指定公开更新仓库时，生成供手动下载的发行包。

先确定要发布的版本并更新根包与 lockfile。审阅并提交版本改动后，再创建和推送标签。以下以准备发布 `0.1.1` 为例。 [更新日志](../CHANGELOG.md)

```sh
npm version 0.1.1 --no-git-tag-version
# 审阅并提交本次发布的文件，确认当前 commit 对应发布版本。
git tag v0.1.1
git push origin HEAD
git push origin v0.1.1
```

标签必须是 `vX.Y.Z` 或 `vX.Y.Z-beta.1` / `vX.Y.Z-rc.1` 等有效预发布形式，并与 `package.json.version`、`package-lock.json.version`、lockfile 根包版本完全一致。不接受 `+build` 元数据。workspace 内部包版本无需跟随应用版本同步。

稳定标签生成普通 Release；带预发布段的标签生成 Prerelease。也可以在 Actions → Release → Run workflow 中填写已经存在的标签，按该标签的确定 commit 重新运行。不要移动已发布标签。

## 产物和门禁

| Runner | 产物 |
| --- | --- |
| macos-15 / arm64 | `OpenMusic-<version>-mac-arm64.dmg`、`.zip` |
| macos-15-intel / x64 | `OpenMusic-<version>-mac-x64.dmg`、`.zip` |
| windows-2025 / x64 | `OpenMusic-<version>-win-x64-setup.exe` |
| ubuntu-24.04 / x64 | `OpenMusic-<version>-linux-x86_64.AppImage`、`OpenMusic-<version>-linux-amd64.deb` |

每个架构在对应原生 runner 上构建。配置不同时固定多个架构，避免 electron-builder CLI 架构参数与配置合并后重复打包。实际文件名包含平台与架构，下载各 job artifacts 时保留独立目录，先检查重名、缺失和空文件，再汇总七个安装包和 `SHA256SUMS`。开启自动更新后还会收集更新清单和差分文件。

发布配置沿用 Electron 自身安装脚本的做法，使用锁定 npm 包内的 `checksums.json` 校验运行时下载。根包声明、lockfile 和已安装 Electron 的版本必须一致，四个目标的 SHA-256 条目必须完整；不依赖每次重新下载远端 `SHASUMS256.txt`，也不关闭校验。打包最多尝试三次，间隔 30 / 60 秒；重试只清理 CI 生成的 `release` 输出，保留已校验的下载缓存。三次均失败仍阻止发布。

Release job 等待全部构建成功，先创建 draft、上传所有文件并复查完整性，最后才公开。失败保留 draft，重新运行可补齐；已公开完整版本直接保留，不用本次重新构建的字节覆盖。已公开但缺失资产的版本需要明确处理，工作流不会静默删除或改写。只有发布 job 有 `contents: write` 权限；其余 job 为只读。第三方 Actions 固定到已核实的 commit。

实录音源由 `npm ci` 自动从仓库分片恢复。完整 SF3 和许可随 `public → resources/assets` 分发，分片留在源码仓库。发布源码需要包含音源分片、manifest 和许可证。安装包排除早期可选音源的存档目录与旧试听文件。

每个平台的 `files` 都显式包含 `out/**/*` 和 `package.json`。electron-builder 26 会分别处理全局和平台文件规则，平台里只写排除项可能把整个仓库纳入安装包。SQLite 保留当前目标对应的一个预编译文件并解包到 `app.asar.unpacked`，Linux 的 AppImage 和 DEB 使用 glibc 版本。Electron 仅保留英文和简体中文，macOS 使用 `en`、`zh_CN`，Windows 和 Linux 使用 `en-US`、`zh-CN`。

根包的 `dependencies` 只声明安装后需要从磁盘加载的模块，目前是 `better-sqlite3` 和 `electron-updater`。桌面源码依赖在 `apps/desktop/package.json` 声明，由 Electron Vite 打入应用。各工作区负责声明自身使用的依赖，例如 SQLite 检查点所需的 LangChain 包由 `packages/music-generation-node` 声明。新增外置模块时需要同步更新桌面工作区的 `peerDependencies`。

日常单测检查桌面端和各工作区的运行时导入，分别核对根包和桌面工作区在锁文件中的依赖路径，防止网站、开发工具或 npm 自动安装的 peer 掩盖缺失依赖。另有故障测试验证模型或作曲模块无法加载时仍可打开作品、保留草稿。

发布任务在每个原生 runner 上将应用复制到仓库外的临时目录，使用独立的用户目录和作品库。任一检查失败会停止该平台的产物归档。

- 检查 `app.asar` 内的必需依赖及 peer 依赖，核对 SQLite 原生文件、Electron 语言包、字体、图标、音源和预备拍采样。
- 用应用自带的 Electron 在 Node 模式下加载桌面服务，模拟主进程消息，检查初始化和作品库读取。打开示范曲并发起作曲，在模型和作曲模块加载完成、请求凭据时主动中止，确认没有写入任务后关闭服务。随后用 Playwright 启动实际应用，验证桌面窗口能通过预加载脚本读取作品库并显示示范曲乐谱。Linux 使用 Xvfb。
- 通过安装包中的 `openmusic` 启动器运行 `doctor --json`、`skill-path`、`status` 和 MIDI 导出，核对版本、`skills/open-music` 文件和生成服务的 SQLite 数据库。测试使用临时任务记录，无需模型密钥。

## GitHub Releases 应用内更新

Windows 和 Linux 使用 `electron-updater 6` 的 GitHub provider。macOS 可启用 Sparkle。GitHub 托管安装包和更新清单，无需自建更新 API；不要把 Release 网页 URL 当作 `setFeedURL`，也不要自行抓取网页或覆盖应用文件。

OpenMusic 默认从 `drl990114/open-music` 的 GitHub Releases 检查更新。需要使用独立更新仓库时，在源码仓库的 Settings → Secrets and variables → Actions 配置以下值。

| 配置 | 含义 |
| --- | --- |
| Variable `UPDATE_REPOSITORY` | 指定公开更新仓库，格式 `owner/repository`。留空时，公开源码仓库使用自身，私有或内部仓库保留手动发布。 |
| Secret `UPDATE_RELEASE_TOKEN` | 仅当更新仓库与源码仓库不同时需要；令牌对目标仓库有 Contents read/write 权限。源码读取继续使用源仓库 `GITHUB_TOKEN`。 |

私有源码仓库应另建一个仅存发布产物的 **public** 仓库并初始化 README，使默认分支已有提交。不要为了客户端更新把访问令牌打包进应用。发布脚本会核实目标仓库公开；客户端只包含公开的更新地址、平台能力标记和可选的 Sparkle 公钥。跨仓库目标 tag 可由 GitHub 在目标默认分支创建，它与私有源码 commit 不相同；草稿正文记录源仓库和 commit，上传前后都重新核实源码 tag。已有目标 Release 若不匹配源 commit，会停止而不是替换。

CI 继续使用 `electron-builder --publish never`，此参数只禁止 builder 上传。配置 provider 后，builder 仍生成应用内 `app-update.yml` 和发布用清单；原有集中上传 draft → 检查完整性 → 公开的步骤负责发布全部文件。稳定版包括：

- `latest.yml`、`latest-mac.yml`、`latest-linux.yml`。
- macOS DMG/ZIP 和 Windows EXE 的 `.blockmap`；AppImage 使用包内 blockmap。
- 七个安装包及涵盖以上全部文件的 `SHA256SUMS`。

准备发布时，在 `CHANGELOG.md` 的 `## X.Y.Z` 标题下填写该版本的用户可见变更。发布流程会把对应版本的 Markdown 写入更新清单，桌面端发现更新后可在「应用更新」中查看。清单没有日志时，桌面端使用 GitHub 发布订阅中对应版本的正文，仍无正文时可打开该版本的发布页。

两个 macOS job 会生成同名 `latest-mac.yml`，收集脚本验证版本、目标文件名、SHA-512 和文件大小后合并 `files[]`，保留 arm64/x64 两套安装包。其他重复文件、缺失清单或差分文件、错误版本或校验和均阻止公开。`vX.Y.Z-beta.1` / `rc.1` 使用 `beta*.yml` / `rc*.yml` 并发布为 Prerelease，不写稳定版 `latest*.yml`。当前客户端统一检查稳定版 `latest` 通道，不接收预发布或降级；预览版也可以发现后续更高版本的正式发布。

Windows NSIS、Linux AppImage 和官方 Debian 包支持应用内下载安装。Debian 安装时由系统包管理器确认权限。未启用 Sparkle 时，macOS 继续使用原有更新策略，Developer ID 版可以应用内更新，临时签名版打开发布页手动安装。每次启动时，主窗口加载后立即在后台检查更新，随后每四小时检查一次。发现新版本时，右下角通知可打开更新日志、下载更新或前往该版本的发布页。用户也可以在设置中主动检查、下载并选择保存后重启。重启前先保存作品和草稿，再停止后台任务。保存失败或用户取消时会保留当前会话。

已经发布的 `v0.0.1` 安装包缺少包内更新配置。该版本的用户需要从 GitHub Releases 手动安装首个启用更新的版本，之后才能在应用内收到后续稳定版更新。

首次远端发布仍需检查实际 assets 和签名，并用两个真实安装版本完成一次升级验收。单测验证的是资产处理和状态流程，不能证明 GitHub 网络、系统签名或安装器已经可用。

## macOS Sparkle 更新

在 GitHub Actions 为稳定版配置以下两项。先保管好私钥并配置 Secret，再设置公钥变量。没有公钥时沿用原流程。启用后，缺少私钥或公私钥不匹配会阻止发布。

- Variable `SPARKLE_PUBLIC_KEY` 存储 Ed25519 的 32 字节裸公钥，使用标准 Base64。
- Secret `SPARKLE_PRIVATE_KEY` 存储同一密钥对的 PKCS#8 DER 私钥，使用标准 Base64。只有发布任务的独立签名步骤使用它。不要放进仓库、客户端或普通环境变量文件。

首次配置可在安全的本地终端生成一次。以下命令只打印公钥，将私钥写入用户主目录，不覆盖已有文件。请将私钥安全备份并作为 Secret 的值保存。后续版本沿用同一密钥对，直接更换公钥会导致已安装版本无法验证新版本。

```sh
node --input-type=module <<'NODE'
import { generateKeyPairSync } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
writeFileSync(join(homedir(), '.openmusic-sparkle-private'),
  privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600, flag: 'wx' })
console.log(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'))
NODE
```

首次使用 Sparkle 的用户需手动安装一次支持该功能的版本。将应用移出磁盘映像后运行。此后客户端按架构读取 GitHub Releases 的 `appcast-arm64.xml` 或 `appcast-x64.xml`，验证清单和 ZIP 签名，后台下载并提示「保存并重启更新」。保存失败或取消时保持当前会话。两份清单也会列入 `SHA256SUMS`。Sparkle 更新签名与 Apple Developer ID、公证各自独立，首次安装仍可能出现系统信任提示。预发布版不生成这两份清单。

在 macOS 上，建议使用 Node 24.15 或更高的 24.x 和 Xcode 命令行工具。先运行 `npm run sparkle:prepare`，再运行 `npm run test:sparkle`。测试为本机架构生成两个临时应用，通过一次性密钥和本机 HTTP 服务验证启动自动下载、用户确认、原路径重启和作品保留。运行 `npm run test:sparkle -- --tamper` 还会先后提供错误签名的清单和损坏的 ZIP，确认客户端拒绝后能重试。无需发布凭据。测试版本号与仓库版本相互独立。

## 可选签名配置

在 GitHub 仓库 Actions secrets 中按需要配置，不要把证书或密码提交到仓库：

| Secret | 用途 |
| --- | --- |
| `MAC_CSC_LINK` | macOS Developer ID Application 证书，electron-builder 支持的 base64 P12 / 链接 |
| `MAC_CSC_KEY_PASSWORD` | macOS 证书密码，可按证书需要留空 |
| `APPLE_ID` | Apple 公证账号 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple 专用密码 |
| `APPLE_TEAM_ID` | Apple Developer Team ID |
| `WIN_CSC_LINK` | Windows 代码签名证书，electron-builder 支持的格式 |
| `WIN_CSC_KEY_PASSWORD` | Windows 证书密码 |

没有凭据时仍可构建发布：macOS 显式使用 ad-hoc 签名，未做 Developer ID 签名及 Apple 公证；Windows 未进行发行商签名。系统可能显示相应信任提示。配置 macOS 证书后启用 hardened runtime；证书和三项 Apple 公证凭据齐全时启用公证。证书存在但无效、签名或公证失败会阻止该平台构建，不会自动改成无签名发布。

CI 为 Debian 包设置项目维护者名和 GitHub 首页，不虚构个人邮箱。正式提交 Debian 软件仓库时仍需按其政策补齐维护者联系信息。

## 参考与范围

发布分为质量检查、构建和发布三个阶段。Electron Vite 构建应用代码，electron-builder 打包静态资源和原生依赖，应用内更新由 electron-updater 负责。

- [electron-builder v26 发布说明](https://www.electron.build/v26/docs/publish/)及[macOS 签名](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/)：与仓库锁定的 26.15.3 对照，不照搬尚未采用的主要版本行为。
- [electron-builder v26 自动更新](https://www.electron.build/v26/docs/features/auto-update/)：GitHub provider、平台产物、更新事件和签名要求。
- [GitHub immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)：草稿上传完整后再发布。

本地检查和模拟 GitHub API 的单测不能代替第一次远端矩阵构建、安装包启动、真实证书签名或设备音频验收。
