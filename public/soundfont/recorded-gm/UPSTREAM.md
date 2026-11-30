# 实录音源技术说明

完整的 General MIDI 音源基于 MuseScore General HQ 0.2.1，加入 FreePats 等来源的乐器录音采样。`Recorded_GM.sf3` 可独立加载并离线使用。

音色覆盖 128 个 GM 乐器槽位、321 个预设和 39 个鼓组预设。保留 MuseScore 的 311 个预设，并增加 10 个实录预设。由实录预设取代的 9 个原旋律预设移至 bank 100，原标准鼓组移至 bank 128 / program 100。预设编号从 0 开始。

## 使用

在 OpenMusic 播放器的「默认音源」中选择 **实录音源**。对于单独指定音源的音轨，可以选择「跟随默认音源」。主乐器使用 bank 0 / program 0–127，鼓组使用 bank 128。OpenMusic 的默认增益为 **0.8**。

## 1.0.1 杂音修复

新增实录采样在 Vorbis 编码前统一乘以 0.94（约 −0.54 dB），保留原采样率、长度、循环点、音域和力度层。编码后使用 `stb-vorbis@0.0.6` 检查未经截断的浮点解码，峰值必须不超过 0.99；避免满幅录音在有损解码后越界，进入 FluidSynth 的 16 位采样转换时产生异常尖峰。MuseScore 基础采样继续保留原始字节。

## 实录版本

| 位置 | 音色 | 采样来源 | 许可 |
| --- | --- | --- | --- |
| 0:0 | Yamaha Disklavier Pro 三角钢琴 | Zenph Studios / FreePats YDP | CC BY 3.0 |
| 0:24 | 西班牙尼龙吉他 | FreePats Spanish Classical Guitar | CC0 |
| 0:27 | 清音电吉他 | FreePats FSBS Clean #1 | CC0 |
| 0:30 | 失真电吉他 | FreePats FSBS Distorted #2 | CC0 |
| 0:33 | 指弹贝斯 | FreePats Finger Bass YR | CC0 |
| 0:34 | 拨片贝斯 | FreePats Picked Bass YR | CC0 |
| 0:46 | 音乐会竖琴 | Versilian Community Sample Library / FreePats | CC0 |
| 0:71 | 单簧管 | Tyler Dence、Kaili Dence / FreePats | CC0 |
| 0:74 | 木制竖笛 | Eugene Vlaskin / FreePats | CC0 |
| 128:0 | 原声鼓组 | Lars Muldjord / FreePats MuldjordKit | CC BY 4.0 |

其余乐器和扩展音色沿用 MuseScore General HQ，包含钢琴、键盘打击乐、风琴、吉他、贝斯、弦乐、合奏、人声、铜管、簧管、笛类、合成器、民族乐器、打击乐和音效。电子乐器与音效保留其原本的合成音色。

专用库缺少的音高、力度或打击乐音符由原 GM 预设补足，防止导入曲谱时出现无声区域。没有删掉所选来源的力度层，也没有改变采样率。SF2 转为 Vorbis quality 0.7 的 SF3，有损压缩并不等于无损原始录音。保留原有包络、循环、调音和立体声信息；上游 SF2 本来未包含的 SFZ 随机轮换、踏板噪声或独立释放触发功能不会凭空增加。

## 制作方式

音源使用 SpessaSynth Core 4.3.22 读写 SoundFont，使用 sl-web-ogg 2.0.1 的 Xiph Vorbis 编码器压缩采样。OpenMusic 使用 SpessaSynth 进行实时播放和 WAV 导出。

合并时将重复的乐器参数提升到全局区域，并将大型立体声乐器按声像拆分为等效区域，使标准 SoundFont 的 16 位索引保持在有效范围内。运行 `npm run assets:prepare` 可从随附分片恢复文件。

## 来源与署名

源文件、下载地址、版本、SHA-256、制作参数和预设映射见 `source.json`，原作者说明及完整许可见 `licenses/`，完整预设表见 `PRESETS.md`。

MuseScore General HQ 及 FluidR3 作者的 MIT / PD / CC0 说明见 `licenses/musescore/`。YDP 钢琴由 Zenph Studios 的 Dr. Mikhail Krishtal 团队为 OLPC 录制，由 Roberto 为 FreePats 制作 SoundFont，按 CC BY 3.0 使用。MuldjordKit 由 Lars Muldjord 录制、Roberto 为 FreePats 改编，按 CC BY 4.0 使用。其余具体音源采用各自附带的 CC0 声明。

官方来源：[FreePats](https://freepats.zenvoid.org/)、[YDP 钢琴](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html)、[MuldjordKit](https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html)、[SpessaSynth](https://github.com/spessasus/spessasynth_core)、[sl-web-ogg](https://github.com/erikh2000/sl-web-ogg)。
