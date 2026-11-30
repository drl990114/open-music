# 实录音源 — OpenMusic

OpenMusic 的默认实录音源基于 MuseScore General HQ，加入 FreePats 等来源的乐器录音采样。实时播放与 WAV 导出使用 SpessaSynth Core 4.3.22。

- `Recorded_GM.sf3`（1.0.1）共有 182,045,520 字节（约 174 MiB），SHA-256 为 `46f93b2d840c833e071a56d122e71a0a41b37337425186bc4dcde42de166ef8d`。
- 128 种 GM 乐器，321 个预设、39 个鼓组。钢琴、尼龙/清音/失真吉他、指弹/拨片贝斯、竖琴、单簧管、竖笛和标准鼓组包含专用实录采样；其余保留基础库音色。电子乐器与音效仍可能为合成声音。
- `source.json` 记录采样来源、版本、下载地址和哈希。`PRESETS.md` 列出所有预设，`UPSTREAM.md` 说明编制和制作方式。
- `licenses/` 保留原作者的全部署名与许可。YDP 钢琴由 Zenph Studios 的 Dr. Mikhail Krishtal 团队录制，由 Roberto 为 FreePats 制作，CC BY 3.0；MuldjordKit 由 Lars Muldjord 录制、Roberto 改编，CC BY 4.0。其余专用库为 CC0；MuseScore 基础库的 MIT / PD / CC0 声明及采样来源表均保留。

在播放器的「默认音源」中也可选择 GeneralUser GS。默认实录音源已包含吉他和贝斯的专用采样。实时播放与 WAV 导出沿用手动逐轨设置，加载失败时会显示错误。完整音源和轻量音源均可离线使用。

音源经过 GM 预设映射、缺失区域补全、参数整理及 Vorbis SF3 压缩。OpenMusic 统一了音源的名称元数据，沿用原采样与预设。原始文件与当前资源的哈希见 `integration.json`。

仓库在 `assets/soundfonts/recorded-gm/` 保存四个不超过 48 MiB 的分片和 SHA-256。安装依赖、开发、构建和打包命令自动运行 `npm run assets:prepare`，也可手动运行。脚本流式合并分片，核对每片及完整文件的哈希后原子替换输出。有效的现有文件会直接复用。

官方来源：[FreePats YDP](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html)、[FreePats MuldjordKit](https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html)、[SpessaSynth Core](https://github.com/spessasus/spessasynth_core)。
