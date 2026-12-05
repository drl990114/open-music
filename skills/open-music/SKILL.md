---
name: open-music
description: Compose editable multitrack scores, discuss or revise passages, turn lyrics into vocal songs with YuE2-Turbo, and audition or export music in OpenMusic. 适用于 OpenMusic 多轨写谱、选段改谱、歌词成歌、试听混音与导出。
---

# OpenMusic

只写风格提示、歌词或讨论用户给出的音乐素材时，可直接使用下方指南。需要生成、校验或导出文件时，先确认本机有哪些可用入口。

1. 运行已安装的 OpenMusic CLI 的 `doctor --json`。macOS / Linux 先查 `~/.local/bin/openmusic`，Windows 先查 `%LOCALAPPDATA%\OpenMusic\bin\openmusic.cmd`，再查 PATH 中的 `openmusic`。启动器不在这些位置时，见[安装位置与源码回退](references/score-cli.md#找到可用的-cli)。
2. 检查退出码为 0，JSON 中的 `name` 为 `openmusic`、`runtime` 为 `desktop`、`apiVersion` 为 `1`，并从 `commands` 确认目标命令存在。后续使用这一次验证过的可执行路径。拿到用户指定的文件和目标目录后直接执行相应命令。
3. 安装版缺少目标命令时，可通过桌面界面处理作品内操作，或使用已准备好的 OpenMusic 源码 CLI。两者都不可用时，交付本次仍能完成的部分，例如歌词、编曲需求或具体导出步骤，并指出待执行的操作。

| 用户的目标 | 从这里开始 |
| --- | --- |
| 从描述写出可编辑的器乐曲谱 | 见[多轨写谱](references/generate-music.md)。需要曲风或配器示例时看[风格速查](references/styles.md)。调用模型生成或在本机组装时用[曲谱 CLI](references/score-cli.md)，编写音符时查[记谱与合奏](references/composition.md)。 |
| 讨论已有曲谱、改几小节、比较候选或恢复版本 | 见[讨论与改谱](references/edit-score.md)。先定位当前版本、音轨和小节。只想了解某段音乐时，用「讨论音乐」。 |
| 为歌词写风格提示，或生成带人声的录音 | 只要文案时用[歌词与曲风写作](references/songwriting.md)。要实际生成、比较歌曲版本或另存原唱 FLAC、原始 ABC 时，看[歌词成歌](references/generate-song.md)。 |
| 循环试听、调整分轨混音，或导出已有曲谱 | 见[试听与导出](references/export-score.md)。已有 OpenMusic 曲谱 JSON 时优先用 CLI 导出 Guitar Pro 或 MIDI。作品内试听、按当前混音导出 WAV 走桌面端。 |

例如，用户要把一版 YuE2 歌曲带进 DAW 时，先找到该版本的 ABC，创建可编辑曲谱。采用候选后，再从当前曲谱导出 MIDI。用户只要原唱录音时，直接另存该版本的 FLAC。

交付曲谱或音频时，注明实际版本、已保存的文件和试听情况。
