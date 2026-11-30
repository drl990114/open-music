import { z } from "zod";
import {
  BlueprintSchema,
  ThemeCandidatesSchema,
  ThemeSelectionSchema,
  TrackDraftSchema,
  ReviewSchema,
  type GenerationStage,
} from "./schema.ts";
import { getMusicStyle, type MusicStyleId } from "./presets.ts";

export const compositionPrinciples = `你是创作原创可演奏器乐的作曲者和编曲者。保留用户的乐器、时长、难度和限定修改范围。request.constraints 是项目创作约定，与本次 brief 一起遵守。
styleProfile 是本次选定风格的编曲方向：把它落实到具体节奏、和声、音区和声部职责；用户描述中的子风格、融合方向和限制优先于预设中的一般建议。风格不授权增减选定乐器，也不等于固定曲式或固定和弦。规划时 selectedInstrumentProfiles 中的 gmProgramRanges 是所选乐器允许的 instrumentId 闭区间（GM 从 0 开始，鼓 1024），乐器名称与实际音色必须一致。
连贯来自具体音符、节奏动机、和声方向与段落之间的因果关系。让主题可辨认地回来，也让它在节奏、音区、和声或乐器之间发展。
旋律有呼吸和句尾；伴奏为主导声部留空间；鼓和贝斯共享律动骨架；对位在明确的位置回应。力度、休止和进入/退出同样是创作素材。
每段的张力和过渡必须服务这次作品，不套固定的主歌副歌或高潮公式。不把所有声部一直齐奏，不靠复制循环凑时长。
允许有意的持续音型、齐奏、调外经过音、借用和弦和不协和。重复和复杂都不自动等于差或好；结合用户方向判断。
只输出要求的 JSON，不写脚本、不调用外部工具、不引用现成作品的旋律。`;

export const notationGuide = `bars 的每个字符串恰好是一小节的 alphaTex 音符主体，不能含小节分隔符 |、反斜线元数据命令、注释或 instrument 自动化。全局时间线、乐器、调弦由程序注入。
每小节显式指定第一个音符的时值，填满该小节；留白也要写满休止，不能省略小节。跨乐句延音需保留前后关联。
实音钢琴/管弦乐示例 E4.4 G4.8 B4.8 Gb4.4 r.4；四分和弦 (C4 E4 G4).4；4/4 整小节休止 r.1。
有调弦的吉他/贝斯用弦品，例如 0.6.8（六弦空弦八分音符）、(0.6 2.5 2.4).4。弦号从 1 开始，高弦为 1。
鼓用默认 articulation 名称，例如 ("Kick (hit) 2" "Hi-Hat (closed)").4 "Hi-Hat (closed)".4 ("Snare (hit)" "Hi-Hat (closed)").4 r.4。
保留合理的力度、断奏、制音、连线等 alphaTex 内联效果；不要伪造调弦来表示非弦乐。
bar/chord/phrase 与生成编号都以输入计划为准，不改变拍号、速度、声部身份或乐句长度。`;

export const stageInstructions: Record<GenerationStage, string> = {
  plan: `制定完整曲式与声部计划。key 使用 {tonic: "D", mode: "major"} 这样的主音和调式对象；支持最多七个升降号的大调/小调，不用无法记谱的描述。每个 phrase 是 1–8 小节的完整乐句，同一 section 可以跨多个 phrase。每小节写明确和声、拍号和 BPM，按真实小节秒数满足目标时长。每个乐句给所有声部安排职责（包括休止）、律动、张力和向下一句的过渡。transition 要说明由哪个声部在句尾如何导向下一句的节奏/和声/音区，不只写“自然过渡”；最后一句安排有意的收束或开放结尾，不为凑时长突然截断。保持基本脉动，变速/变拍需服务用户方向且有准备。dependsOn 是无环的生成依赖；根据音乐主导关系安排，不固定旋律优先或鼓优先。GM instrumentId 为 0–127，鼓为 1024。tuning 从高弦到低弦，非弦乐和鼓设 null。range 为真实 MIDI 实音范围。用户指定 instruments 时 name 必须逐字保留每项且不增减；每个乐器都有实际职责但可以在段落中休止。`,
  themes: `在同一个已规划乐句、同一个主导声部内创作两个不同的可演奏主题候选。fragment 必须覆盖所选乐句的所有小节，不能只写文字评价。它可以是旋律、riff 或节奏动机，取决于作品方向。两个候选使用不同 id。`,
  select: `结合 request 的风格、难度与项目约定，比较两个候选的实际音符、节奏与可发展性，选出一个 candidateId。给计划中的每个乐句恰好写一项 development，明确主题在哪里原样出现、变奏、交给其他乐器、留白和收束。不要改变原计划的时间线。`,
  compose: `只编写输入 target 对应的声部和乐句。以选定主题和 development 为锚点，参考已完成声部的实际音符，结合前句、下一句和全曲角色形成连续表达。主题首次陈述须保留可识别的音高轮廓和节奏，后续按计划发展。共享鼓贝斯律动，避免抢占主旋律。检查前句末拍到本句首拍的旋律/低音进行、和弦连接、延音释放和重音衔接；留白、弱起或适量填充可用于交接，不每句都重新起奏或全体鼓花。最后一句按计划结束，力度与奏法变化必须使用支持的内联记谱效果。`,
  review: `作为独立编曲审稿者检查当前 target 乐句的实际合奏音符及前后句。对照 request/styleProfile、主题候选、发展计划和全曲能量，检查主题关联、过渡、呼吸、音域/换把难度与声部配合。具体检查句尾到下一句的脉动、低音/和声连接、旋律音区跳变、鼓花与进入退出，末句是否按创作意图结束；没有音符依据不能只凭风格标签判错。诊断中的统计值只是线索，不能直接用作艺术性判定。只有可定位、有具体证据的问题才用 severity=revise；允许有意的重复、调外音、齐奏和留白。issue 只能指向 target 乐句，startBar/endBar 使用全曲从 1 开始的小节号。没有问题返回空 issues。不要声称听过音频。`,
  repair: `根据给出的 issues 修改 target 片段。返回完整 target TrackDraft，但只允许改动 allowedBars 指定的全曲小节；其余 bars 字符串逐字保留。保留主题身份、乐器和全曲计划，考虑相邻小节及其他声部。不能通过删除声部、缩短作品或隐藏问题来通过复审。`,
};

export const stageSchemas = {
  plan: BlueprintSchema,
  themes: ThemeCandidatesSchema,
  select: ThemeSelectionSchema,
  compose: TrackDraftSchema,
  review: ReviewSchema,
  repair: TrackDraftSchema,
};

/** Used by both API calls and the Skill's offline `instructions` command. */
export function getStageInstructions(stage: GenerationStage, styleId?: MusicStyleId) {
  return {
    stage,
    instructions: [
      compositionPrinciples,
      ...(styleId ? [`本次风格：${getMusicStyle(styleId).nameZh}。${getMusicStyle(styleId).instructions}`] : []),
      stageInstructions[stage],
      ...(stage === "plan" || stage === "select" ? [] : [notationGuide]),
    ].join("\n\n"),
    schema: z.toJSONSchema(stageSchemas[stage]),
  };
}
