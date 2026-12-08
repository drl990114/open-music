<p align="center"><img src="./public/branding/openmusic.png" alt="" width="96" height="96"></p>
<h1 align="center">OpenMusic</h1>
<p align="center"><a href="./README.md">English</a> · <strong>简体中文</strong></p>

OpenMusic 是一款面向 macOS、Windows 和 Linux 的本地优先音乐工作台。用自己选的模型写多轨曲谱，按小节改谱，也能跟着谱面练习。曲谱、对话和版本历史都保存在本机。

[官网与试听](https://www.open-music.art/zh) · [更新日志](./CHANGELOG.md)

## 主要功能

- **写谱与改谱。** 用 Ollama、LM Studio 或兼容的云端 API 创作曲谱、修改选中的小节。先试听和对比候选，再决定是否采用。
- **播放与练习。** 独立调节各轨音量，降低速度或循环指定小节，也可开启节拍器和预备拍。播放已有曲谱无需连接 AI 服务。
- **曲谱导入与导出。** 导入 Guitar Pro 或 OpenMusic JSON 曲谱，导出 Guitar Pro、JSON、MIDI 或器乐 WAV。WAV 附带音源署名文件。
- **歌词成歌。** 接入自己的 YuE2-Turbo 服务，生成带人声和伴奏的歌曲。有 ABC 的版本可转为可编辑曲谱。

## 快速上手

使用 Node.js 24 和 npm，在仓库根目录运行。安装依赖时会一并准备内置音源。

```sh
npm ci
npm run dev
```

1. 在首页点击「打开示范曲」，无需配置模型即可查看和试听《破晓》。
2. 想用 AI 写谱时，在「设置 → 模型与密钥」中选择服务商和模型。
3. 新建作品，进入「创作助手 → 技能 → 多轨写谱」。可以试试「写一段 8 小节、4/4 拍、72 BPM 的入门电吉他练习」。

## 在 Agent 中使用 OpenMusic

桌面应用自带 `openmusic` CLI 和一个 [OpenMusic skill](./skills/open-music/SKILL.md)，覆盖写谱、改谱、歌词成歌和导出。从安装位置打开一次应用后，用 [Skills CLI](https://github.com/vercel-labs/skills) 为自己的 agent 安装与应用同版的 skill。

```sh
openmusic doctor --json
npx skills add "$(openmusic skill-path)" --skill open-music -g
```

如果终端找不到 `openmusic`，macOS 和 Linux 可用 `~/.local/bin/openmusic` 的完整路径。Windows PowerShell 可先运行 `$cli = "$env:LOCALAPPDATA\OpenMusic\bin\openmusic.cmd"`，再运行 `npx skills add "$(& $cli skill-path)" --skill open-music -g`。也可以把 `skill-path` 返回的整个目录复制到 agent 的技能目录。应用升级后，重跑安装命令即可同步 skill。已有源码时，在仓库根目录运行 `npx skills add . --skill open-music -g`。包含此 skill 的版本进入默认分支后，也可直接从 GitHub 安装。

```sh
npx skills add drl990114/open-music --skill open-music -g
```

安装后可以对 agent 说「用 `$open-music` 把这份 song.json 导出成 MIDI」。它会先检查本机 CLI 支持的命令。也可以直接运行 `openmusic export --input song.json --format midi --output arrangement.mid`。试听、作品版本操作和人声生成走桌面应用。旧提示词中显式指定的四个技能名可统一换成 `open-music`，保留具体任务描述。

## 文档与资源

- [架构与本地数据](./docs/ARCHITECTURE.md) · [YuE2 配置](./docs/YUE2.md) · [《破晓》](./docs/WELCOME_SCORE.md)
- [打包与发布](./docs/RELEASE.md) · [第三方署名与许可证](./THIRD_PARTY.md)

运行 `npm run dev:website` 可本地启动官网，运行 `npm run check` 可执行项目检查。

## 开源许可证

OpenMusic 自有源代码采用 [Apache-2.0](./LICENSE)。第三方代码、字体和音源的授权见[第三方许可清单](./THIRD_PARTY.md)。OpenMusic 名称和标志、示范曲谱、录音及封面的使用遵循各自适用的商标与著作权条款。
