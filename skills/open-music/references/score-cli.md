# CLI 与离线工作流

## 找到可用的 CLI

示例中的 `openmusic` 表示通过 `doctor --json` 验证的启动器。可以在没有运行桌面窗口的情况下执行。macOS 和 Linux 可用 `"$HOME/.local/bin/openmusic" doctor --json`，Windows PowerShell 可用 `& "$env:LOCALAPPDATA\OpenMusic\bin\openmusic.cmd" doctor --json`。从安装位置打开一次新版 OpenMusic 会准备用户级启动器。

用户级启动器缺失或返回了其他产品时，查安装包自带的入口：

| 平台 | 可直接运行 `doctor --json` 的入口 |
| --- | --- |
| macOS | 已安装的 `OpenMusic.app/Contents/Resources/bin/openmusic`，通常在 `/Applications` 或 `~/Applications` 下 |
| Windows | 安装目录中的 `resources\bin\openmusic.cmd`，在 PowerShell 用 `&` 调用带空格的完整路径 |
| Linux | deb 安装使用 `/usr/bin/openmusic`；AppImage 使用用户已安装的 `.AppImage` 文件路径 |

探测设短超时。旧版应用可能只支持 GUI；可在桌面界面继续处理作品。若用户没有指定安装位置，且常用位置也找不到可用入口，仅报告当前环境未能发现兼容 CLI。

使用源码回退时，先确认本机有 OpenMusic checkout、Node.js 24 和已安装的仓库依赖。从任意工作目录用 `node "/绝对路径/open-music/packages/music-generation-node/src/cli.ts" doctor --json` 检查 `runtime: "source"` 与能力清单。把后续示例里的 `openmusic` 换成同一条 Node 调用，保留用户输入和目标输出的路径。新 checkout 可在仓库根目录用 `npm ci` 准备依赖。

## 导出已有曲谱

```sh
openmusic export --input song.json --format midi --output arrangement.mid
openmusic export --input song.json --format gp --output arrangement.gp
```

输入是 OpenMusic 的可编辑曲谱 JSON，可用格式为 `json`、`gp` 和 `midi`。为每次导出指定新的目标文件，检查退出码、输出文件及转换警告。需要作品当前版本、应用混音或 WAV 时，见[试听与导出](export-score.md)。

## 需求与模型生成

把需求写成 `brief.json`。示例时长与编制是显式选项，可按用户要求修改：

```json
{
  "brief": "主题从克制到开阔，末段以短回应收束",
  "styleId": "rock",
  "durationSeconds": 30,
  "instruments": ["主音吉他", "节奏吉他", "贝斯", "鼓"],
  "difficulty": "intermediate"
}
```

`constraints` 可填写项目长期约定。`difficulty` 接受 `easy`、`intermediate`、`advanced`。当前规则如下：

```sh
openmusic styles
openmusic request-schema
openmusic instructions plan --style rock
```

CLI 使用当前进程的 `MUSIC_AI_PROVIDER`、`MUSIC_AI_MODEL`、`MUSIC_AI_BASE_URL`、`MUSIC_AI_OUTPUT_MODE` 和按服务需要提供的 `MUSIC_AI_API_KEY`，独立于桌面保存的密钥。兼容端点使用 `openai-compatible` 并填写自己的 base URL。规划、作曲和审阅可用 `MUSIC_AI_PLANNER_*`、`MUSIC_AI_COMPOSER_*`、`MUSIC_AI_REVIEWER_*` 分别覆盖。凭据通过已有环境或安全存储配置，避免将密钥放进请求、脚本或聊天。使用云端模型时，需求和编曲上下文会发往指定服务，按服务商规则消耗额度。`MUSIC_AI_MAX_CALLS` 可设置 1–4096，未设置时为 256。

```sh
openmusic generate --request brief.json --data-dir output/music/runs
openmusic status <run-id> --data-dir output/music/runs
openmusic cancel <run-id> --data-dir output/music/runs
openmusic resume <run-id> --data-dir output/music/runs
```

创建、查询、取消和恢复使用相同的任务数据目录。建议像示例一样显式指定目录，后续命令复用同一路径。也可通过 `MUSIC_DATA_DIR` 统一指定。`generate` 和 `resume` 在前台运行，Ctrl-C 会尝试取消并保留断点，stderr 报告运行 ID 和进度，stdout 是任务结果。先看状态、原因和调用余额，再判断是否恢复；原模型、端点和输出模式需要匹配。失败后保持原任务的运行 ID 和检查点，避免重复提交。

## 由当前 agent 编写，再本地校验组装

1. 读取 `request-schema` 和 `instructions plan --style <id>`，按返回的 blueprint schema 写全曲时间线。每句 1–8 小节，各轨都有职责，允许休止。
2. 按 `instructions themes --style <id>` 为同一轨道、同一乐句创作两个有实际音符的主题。`validate-fragment --plan blueprint.json --input fragment.json --theme` 校验每个候选的 `fragment` 对象。
3. 依 `instructions select --style <id>` 比较两个主题。最终 plan 在 blueprint 上补充 `version: 1`、完整的选定 `theme`、`selectionReason`、逐句的 `development`。把选定主题的片段放入 tracks。
4. 写 `composition.json`，包含 `{request, plan, candidates, tracks, reviews}`。按声部依赖和乐句顺序编配。每个目标先读取实际上下文：

```sh
openmusic instructions compose --style rock
openmusic context --input composition.json --stage compose --track lead --phrase answer
openmusic validate-fragment --plan blueprint.json --input fragment.json
```

`lead` 和 `answer` 需要替换为当前 plan 的 track ID 和 phrase ID。逐轨编写时 tracks 可以尚未完整，但至少要保留已选主题。

5. 所有轨道每句恰有一段后，执行全曲校验，再逐句读取实际合奏复审。发现问题时，按 `repair` 指令局部修订，最多两轮，保留 `allowedBars` 以外的小节字符串。将复审记录写入 reviews，在技术校验通过后组装到新目录：

```sh
openmusic validate --input composition.json
openmusic context --input composition.json --stage review --phrase answer
openmusic assemble --input composition.json --output output/music/my-piece-v1
```

6. `assemble` 和成功的 `generate` 会列出实际产物目录、编译后时长和警告。检查 `song.json`、`score.gp`、`score.mid`、`score.atex`、`plan.json`、`review.json` 以及 `manifest.json`。离线组装状态为 `needs_review`；自动模型复审的 `ready` 同样只是对结构和内容的复审。需要采样 WAV 或主观听感确认时，在桌面中试听、导出。
