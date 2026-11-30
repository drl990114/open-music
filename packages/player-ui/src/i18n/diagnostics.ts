/** Messages emitted by the framework-independent engine and importers. */
export const diagnostics = {
  引擎未能启动: "The engine could not start",
  未找到这份本地曲谱: "This local score was not found",
  "缺少本地曲谱归档，请恢复 public/sample 目录并运行 npm run verify":
    "The local score archive is missing. Restore public/sample and run npm run verify.",
  本地曲谱归档与指定修订不符:
    "The local score archive does not match the requested revision",
  本地音轨编号无效: "Invalid local track ID",
  "缺少音轨 {{id}} 的本地文件": "The local file for track {{id}} is missing",
  本地音轨与归档目录不符: "The local track does not match its archive",
  文件中没有曲谱对象: "The file does not contain a score",
  "曲谱需要包含 1–25 条音轨": "A score must contain 1–25 tracks",
  "音轨 ID 重复或无效": "Track IDs are invalid or duplicated",
  "独立 MIDI 通道无效或重复，鼓轨使用通道 9":
    "MIDI channels are invalid or duplicated; drums use channel 9",
  "小节数需要在 1–3000 之间": "A score must contain 1–3,000 bars",
  "不支持的 MIDI 乐器编号": "Unsupported MIDI instrument number",
  不支持的弦数: "Unsupported string count",
  每小节最多支持四个声部: "Each bar supports up to four voices",
  声部缺少节拍数据: "Beat data is missing from a voice",
  音符时值无效: "Invalid note duration",
  和弦数据无效: "Invalid chord data",
  曲谱过大: "The score is too large",
  "文件不能超过 30 MB": "Files must be no larger than 30 MB",
  "滑入、滑出和拨片滑音的特殊样式尚未映射；已保留音高与时值。":
    "Slide-in, slide-out, and pick-slide styles are not mapped yet; pitches and durations are preserved.",
  "滑入装饰尚未映射；已保留音高与时值。":
    "Slide-in ornaments are not mapped yet; pitches and durations are preserved.",
  "此文件含歌词、和弦图、延长记号或渐变/扫弦效果，其中部分尚未映射；请对照原文件验收。":
    "This file contains lyrics, chord diagrams, fermatas, or fades/brush effects that may not be fully mapped. Compare with the original file.",
  "渐变速度按标注位置的离散速度事件导入。":
    "Tempo ramps are imported as discrete tempo events at their marked positions.",
  "此文件含弱起、摇摆节奏或自由拍；其播放解释仍需对照原文件人工验收。":
    "This file contains pickup bars, swing, or free time. Check playback against the original file.",
  "音量、声像和乐器自动化尚未映射；使用音轨初始设置。":
    "Volume, pan, and instrument automation are not mapped yet; initial track settings are used.",
  循环时间无效: "Invalid loop times",
  循环终点必须晚于起点: "The loop end must come after its start",
  请先选择要循环试听的小节: "Select measures to loop first.",
  选中的小节在演奏顺序中无法连续播放: "The selected measures are not consecutive in playback order.",
  音轨不存在: "Track not found",
  播放器已销毁: "The player has been disposed",
  "音频输出失败，请重新播放": "Audio output failed. Try playing again.",
  "音频 Worker 失败": "The audio worker failed",
  定位时间无效: "Invalid playback position",
  音轨音源须指定当前曲谱中的旋律音轨:
    "A track soundfont must target a melodic track in the current score",
  速度无效: "Invalid playback speed",
  混音参数无效: "Invalid mixer settings",
  主题无效: "Invalid theme",
  谱面容器已被占用: "The score container is already in use",
  曲谱缺少默认音轨: "The score has no default track",
  缩放比例无效: "Invalid zoom level",
  记谱方式无效: "Invalid notation mode",
} as const;
