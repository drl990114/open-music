# OpenMusic 第三方代码与资源

OpenMusic 自有源代码采用 [Apache-2.0](./LICENSE)。以下是随项目分发的第三方代码与资源的许可。

实录音源由 MuseScore General HQ 基础音色和 FreePats 实录预设组成，集成记录与文件哈希见 `public/soundfont/recorded-gm/integration.json`。

| 组件 | 用途 | 许可与随附材料 |
| --- | --- | --- |
| alphaTab 1.8.4 | 曲谱投影、排版、GP/MIDI 导入导出 | MPL-2.0；`public/notices/independent/alphaTab-MPL-2.0.txt`、`SOURCES.md`；仅 package.json 增加 core 入口的补丁随附 |
| jschardet 4.1.0 | 旧版 Guitar Pro 文本编码识别，仅在需要时加载 | 0BSD；`public/notices/jschardet-0BSD.txt`；[上游](https://github.com/aadsm/jschardet) |
| lrc-kit 1.2.1 | 解析歌词与 LRC 时间戳 | MIT，许可见 `public/notices/lrc-kit-MIT.txt`。[上游](https://github.com/weirongxu/lrc-kit) |
| Marked / DOMPurify | 解析和清理发布日志 | Marked 的 MIT 许可及署名见 `public/notices/marked-LICENSE.txt`。DOMPurify © Cure53 和贡献者，分发采用 Apache-2.0，许可全文见 `public/notices/independent/SpessaSynth-Apache-2.0.txt`。 |
| Sonner | 应用更新通知 | MIT，许可见 `public/notices/sonner-MIT.txt`。 |
| [electron-sparkle-updater](https://github.com/Innei/electron-sparkle-updater) / [Sparkle](https://sparkle-project.org/) | macOS 应用更新与验签 | 桥接库的 MIT 许可见 `public/notices/electron-sparkle-updater-MIT.txt`。启用 Sparkle 的安装包随附 `Resources/LICENSE-Sparkle`。 |
| 标准鼓谱位置表 | 独立编辑内核鼓谱映射 | MPL-2.0；完整修改源 `public/notices/independent/percussion.ts` |
| SpessaSynth Core 4.3.22 / stb-vorbis | 实时与离线 SF2/SF3 合成 | Apache-2.0 及解码器原始许可；`public/notices/independent/` |
| Immer 11.2.6 | 不可变曲谱、原子编辑与撤销 | MIT；`public/notices/independent/Immer-MIT.txt` |
| Bravura | 乐谱字体 | SIL OFL 1.1；`public/assets/Bravura-OFL.txt` |
| 实录音源 | 默认 SF3 音色库。包含完整 GM 编制及专用实录预设 | 基础 MuseScore General HQ 为 MIT / PD / CC0，FreePats YDP 钢琴为 CC BY 3.0，MuldjordKit 鼓组为 CC BY 4.0，其余所选专用实录预设为 CC0。作者署名、完整许可、原始处理说明与 SHA-256 位于 `public/soundfont/recorded-gm/` |
| FreePats FSBS Clean / Finger Bass YR / Picked Bass YR | 吉他与贝斯可选音源 | 各文件 CC0；仅这三个已核查包，完整许可、README、来源与哈希位于 `public/soundfont/freepats/` |
| Flite 2.2 / CMU kal | 独立合成数字预备拍 | CMU 许可；生成命令、来源、哈希、完整许可位于 `public/audio/count-in/`；工具本身不分发 |
| Vercel AI SDK 及模型适配器 | 用户自备模型 API 的结构化调用 | Apache-2.0；npm 包保留许可 |
| LangGraph / SQLite checkpointer / Tonal / Zod / proper-lockfile | 作曲工作流、乐理分析、校验、恢复 | MIT；npm 包保留许可 |
| React / Electron / Vite / electron-vite / Floating UI / i18next / idb | 桌面宿主、界面与本地状态 | 各 npm 包许可原样保留 |
| Lucide / lucide-react | 界面图标 | ISC / 部分 Feather 图标 MIT；npm 包保留许可 |
| shadcn/ui / Radix UI / Tailwind CSS / class-variance-authority / clsx / tailwind-merge | 桌面按钮、弹窗、菜单、选择器与样式组合 | MIT。桌面组件按 shadcn/ui 的 Radix 组合方式适配现有主题。许可见 `public/notices/shadcn-ui-MIT.txt` 与各 npm 包。[shadcn/ui 上游](https://github.com/shadcn-ui/ui) |
| Inter / Newsreader / Noto Sans SC / Noto Serif SC | 本地界面字体 | OFL-1.1；Fontsource npm 包保留许可 |

随附曲谱仅包含原项目标记的原创器乐练习与程序生成练习。AI 生成结果的权利与服务条款以用户实际采用的提供商为准；本文件不声明生成录音与乐谱天然一致。

音源和字体是独立授权资源，不能用应用代码的许可覆盖它们。MPL 文件及其修改源应随分发继续保留；完整来源见 `public/notices/independent/SOURCES.md`。
