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

## 文档与资源

- [架构与本地数据](./docs/ARCHITECTURE.md) · [YuE2 配置](./docs/YUE2.md) · [《破晓》](./docs/WELCOME_SCORE.md)
- [打包与发布](./docs/RELEASE.md) · [第三方署名与许可证](./THIRD_PARTY.md)
- [OpenMusic Agent Skill](./skills/open-music/SKILL.md) 支持多轨写谱、选段改谱、歌词成歌和曲谱导出。在仓库根目录运行 `npx skills add . --skill open-music` 即可安装。提示词或脚本中显式指定的 `generate-music`、`edit-score`、`generate-song`、`export-score` 统一改为 `open-music`，并写明具体任务。

运行 `npm run dev:website` 可本地启动官网，运行 `npm run check` 可执行项目检查。
