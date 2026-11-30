/** Shared by the composer UI and generation workflow; intentionally browser-safe. */
export const MUSIC_STYLES = [
  {
    id: "auto", nameZh: "跟随描述", nameEn: "Follow the brief",
    descriptionZh: "由你的描述决定，也可以融合多种风格", descriptionEn: "Use your description, including blended styles",
    instructions: "从 brief 和项目约定推断风格、律动与音色；未指定时选择适合这次情绪和编制的方向，在 concept 中说明。允许混合风格，不默认套用流行或摇滚公式。",
  },
  {
    id: "pop", nameZh: "流行", nameEn: "Pop",
    descriptionZh: "清晰主题、呼吸感和层次变化", descriptionEn: "Clear themes, breathing room and evolving layers",
    instructions: "用易辨认的短动机、清晰乐句和有方向的和声组织流行器乐。主导声部留出呼吸，伴奏密度随段落变化；旋律回归可用配器或节奏变奏，不强制固定主歌副歌或四和弦。",
  },
  {
    id: "rock", nameZh: "摇滚", nameEn: "Rock",
    descriptionZh: "Riff 推进、鼓贝斯配合与动态对比", descriptionEn: "Driving riffs, a locked rhythm section and dynamics",
    instructions: "让 riff 或旋律成为摇滚的记忆点，底鼓、贝斯与节奏声部共享重音骨架。主音在空隙回应，按用户情绪安排清音、过载或强弱对比；段落衔接用可定位的引入或收束，不每句都加满鼓花。",
  },
  {
    id: "folk", nameZh: "民谣", nameEn: "Folk",
    descriptionZh: "自然歌唱性、分解和弦与克制编配", descriptionEn: "Songlike phrasing, arpeggios and restrained arrangement",
    instructions: "以自然歌唱性的器乐旋律和可演奏的拨弦/分解伴奏建立民谣表达，低音连接和弦且保留句尾呼吸。让装饰与配器进入服务叙事，不把全部声部写成持续扫弦；只使用用户选定的乐器。",
  },
  {
    id: "jazz", nameZh: "爵士", nameEn: "Jazz",
    descriptionZh: "切分、和声色彩与声部对话", descriptionEn: "Syncopation, harmonic color and musical conversation",
    instructions: "按用户方向选择 swing、straight 或其他爵士律动，并在 groove 中明确；需要摇摆时把长短节奏写为可播放的具体时值，不能只写 swing 标签。和弦色彩、导向音和伴奏留白服务旋律，低音可行走也可稀疏，避免机械堆叠延伸音或强制 walking bass。",
  },
  {
    id: "blues", nameZh: "蓝调", nameEn: "Blues",
    descriptionZh: "问答动机、蓝调色彩与松紧律动", descriptionEn: "Call and response, blues colors and a relaxed pulse",
    instructions: "用有呼吸的问答动机、蓝调音色和节奏重音形成蓝调表达；shuffle 的长短关系要落实为记谱时值。借用音与张力要有意图，句尾可保留悬念；不强制所有作品都是十二小节，不为炫技塞满快速音群。",
  },
  {
    id: "funk", nameZh: "放克", nameEn: "Funk",
    descriptionZh: "切分律动、短音与精确留白", descriptionEn: "Syncopated grooves, short notes and precise space",
    instructions: "用切分、短音、休止与重音组织放克律动。贝斯和底鼓互相咬合，吉他/键盘避开彼此的节奏位置，旋律可用短句回应；保持核心 pocket，以进入退出和小变奏发展，避免所有声部同时铺满十六分音符。",
  },
  {
    id: "electronic", nameZh: "电子", nameEn: "Electronic",
    descriptionZh: "循环动机、层次进入与节奏变化", descriptionEn: "Looping motifs, layered entrances and rhythmic changes",
    instructions: "用可记谱的脉冲、低音与短动机表达电子音乐，重复通过层次进入、音区、重音或和声发展。只用选定乐器及 GM 可用音色，不承诺音频合成器滤波、sidechain 或制作特效；不强制四踩或 drop，按 brief 决定能量曲线。",
  },
  {
    id: "ambient", nameZh: "氛围", nameEn: "Ambient",
    descriptionZh: "缓慢演变、持续音与空间感", descriptionEn: "Slow evolution, sustained notes and space",
    instructions: "以稀疏事件、缓慢声部进行与音区变化建立氛围。持续音和休止仍需准确填满时间线，前后乐句连接有意图；允许无鼓或鼓轨长时间留白。不要靠随机长音或缺失内容凑时长，也不声称记谱本身实现混响或音频纹理。",
  },
  {
    id: "cinematic", nameZh: "影视", nameEn: "Cinematic",
    descriptionZh: "叙事动机、配器发展与自然收束", descriptionEn: "Narrative motifs, orchestration and a purposeful ending",
    instructions: "用可辨认的叙事动机和有方向的和声/配器变化表达影视感。段落有铺垫、转折或余韵，但不强制一路堆叠到高潮；在用户已选编制内分配低音、纹理和主导声部，不擅自加入管弦乐或打击乐轨道。",
  },
  {
    id: "lofi", nameZh: "Lo-fi", nameEn: "Lo-fi",
    descriptionZh: "松弛短句、温和和声与节制重复", descriptionEn: "Relaxed phrases, gentle harmony and restrained repetition",
    instructions: "以松弛的短句、温和和声色彩、疏密适度的鼓贝斯形成 lo-fi 器乐。重复保留细微的节奏、旋律或配器变化，留出呼吸；不要用任意时值偏差制造松弛，也不声称曲谱能生成磁带噪声、采样质感或音频失真效果。",
  },
  {
    id: "metal", nameZh: "金属", nameEn: "Metal",
    descriptionZh: "紧密 Riff、制音与鲜明力度", descriptionEn: "Tight riffs, palm muting and strong dynamics",
    instructions: "以可演奏的 riff、制音与重音建立金属表达，让底鼓和低音的节奏紧密配合，主音与节奏声部分工明确。速度、换把跨度和密度服从用户难度；低调弦必须在计划中明确且保持真实音域，不强制全曲高速或连续双踩。",
  },
] as const;

export type MusicStyleId = typeof MUSIC_STYLES[number]["id"];

export function isMusicStyleId(value: unknown): value is MusicStyleId {
  return typeof value === "string" && MUSIC_STYLES.some(style => style.id === value);
}

export function getMusicStyle(id?: MusicStyleId) {
  return MUSIC_STYLES.find(style => style.id === id) ?? MUSIC_STYLES[0];
}

export const BAND_INSTRUMENTS = [
  { id: "lead-guitar", nameZh: "主音吉他", nameEn: "Lead guitar" },
  { id: "rhythm-guitar", nameZh: "节奏吉他", nameEn: "Rhythm guitar" },
  { id: "bass", nameZh: "贝斯", nameEn: "Bass" },
  { id: "drums", nameZh: "鼓", nameEn: "Drums" },
  { id: "piano", nameZh: "钢琴", nameEn: "Piano" },
  { id: "keyboard", nameZh: "键盘", nameEn: "Keyboard" },
  { id: "acoustic-guitar", nameZh: "原声吉他", nameEn: "Acoustic guitar" },
  { id: "strings", nameZh: "弦乐", nameEn: "Strings" },
  { id: "saxophone", nameZh: "萨克斯", nameEn: "Saxophone" },
] as const;

export const DEFAULT_BAND_INSTRUMENTS: readonly string[] = ["主音吉他", "节奏吉他", "贝斯", "鼓"];

export function instrumentsForTemplate(template: "piano" | "guitar" | "band"): string[] {
  return template === "piano" ? ["钢琴"] : template === "guitar" ? ["吉他"] : [...DEFAULT_BAND_INSTRUMENTS];
}

const guitarPrograms = [[24, 31]] as const;
/** Zero-based GM programs, matching alphaTab's playbackInfo.program. */
const selectedInstrumentPrograms: Record<string, readonly (readonly [number, number])[]> = {
  主音吉他: guitarPrograms,
  节奏吉他: guitarPrograms,
  吉他: guitarPrograms,
  原声吉他: [[24, 25]],
  贝斯: [[32, 39]],
  鼓: [[1024, 1024]],
  钢琴: [[0, 7]],
  // GM 47 is timpani, not a string instrument.
  弦乐: [[40, 46], [48, 51]],
  萨克斯: [[64, 67]],
  // A keyboard may intentionally play organs, pads or sampled orchestral sounds.
  键盘: [[0, 127]],
};

export function getSelectedInstrumentProfile(name: string) {
  return Object.hasOwn(selectedInstrumentPrograms, name)
    ? { name, gmProgramRanges: selectedInstrumentPrograms[name] }
    : undefined;
}
