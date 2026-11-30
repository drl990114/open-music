import { exporter, importer, midi, model, Settings } from "@coderline/alphatab";
import { convertScore } from "@local-score/importers/guitar-pro";
import { validateSong } from "@local-score/importers";

/** Convert authored alphaTex with the same import model as the local player. */
export function compileAlphaTex(
  source: string,
  options: { allowSilence?: boolean } = {},
) {
  if (!source.trim()) throw new Error("alphaTex 源文件为空");
  const settings = new Settings();
  const parser = new importer.AlphaTexImporter();
  parser.logErrors = false;
  parser.initFromString(source, settings);
  let score;
  try {
    score = parser.readScore();
  } catch (error) {
    const errors = [
      parser.lexerDiagnostics,
      parser.parserDiagnostics,
      parser.semanticDiagnostics,
    ].flatMap((bag) => bag.errors);
    if (errors.length)
      throw new Error(errors.map((item) => item.message).join("\n"), {
        cause: error,
      });
    throw error;
  }
  const diagnostics = [
    parser.lexerDiagnostics,
    parser.parserDiagnostics,
    parser.semanticDiagnostics,
  ];
  const errors = diagnostics.flatMap((bag) => bag.errors);
  if (errors.length)
    throw new Error(errors.map((error) => error.message).join("\n"));

  // finish() inserts a duplicate initial instrument event needed by GP export.
  // Ignore only that event in JSON conversion, retaining all real automations.
  const firstBeats = score.tracks.flatMap((track) =>
    track.staves.flatMap(
      (staff) =>
        staff.bars[0]?.voices.flatMap((voice) =>
          voice.beats[0] ? [{ beat: voice.beats[0], track }] : [],
        ) ?? [],
    ),
  );
  const saved = firstBeats.map(({ beat }) => beat.automations);
  let song;
  try {
    for (const { beat, track } of firstBeats)
      beat.automations = beat.automations.filter(
        (automation) =>
          automation.type !== model.AutomationType.Instrument ||
          automation.value !== track.playbackInfo.program ||
          automation.ratioPosition !== 0,
      );
    song = validateSong(convertScore(score));
  } finally {
    firstBeats.forEach(({ beat }, index) => {
      beat.automations = saved[index];
    });
  }

  const warnings = new Set([
    ...(song.warnings ?? []),
    ...diagnostics.flatMap((bag) => bag.items.map((item) => item.message)),
  ]);
  const melodicChannels = Array.from({ length: 16 }, (_, i) => i).filter(
    (i) => i !== 9,
  );
  let drumUsed = false;
  let soundingNotes = 0;
  for (const part of song.parts) {
    if (part.instrumentId === 1024) {
      if (drumUsed)
        throw new Error(
          "此导出工具支持一个鼓 part；请合并鼓声部或使用作品专用通道策略",
        );
      part.midiChannel = 9;
      drumUsed = true;
    } else {
      const channel = melodicChannels.shift();
      if (channel === undefined)
        throw new Error("旋律 part 超过 15 个可用 MIDI 通道");
      part.midiChannel = channel;
    }
    if (part.measures.length !== score.masterBars.length)
      throw new Error(`${part.name}: 各轨小节数不一致`);
    for (const tempo of part.automations?.tempo ?? [])
      if (!Number.isFinite(tempo.bpm) || tempo.bpm <= 0)
        throw new Error(`${part.name}: BPM 必须是正数`);
    for (const [barIndex, measure] of part.measures.entries()) {
      const location = `${part.name} / 第 ${barIndex + 1} 小节`;
      const signature = measure.signature;
      if (
        !signature ||
        !signature.every((value) => Number.isInteger(value) && value > 0)
      )
        throw new Error(`${location}: 拍号无效`);
      for (const voice of measure.voices) {
        if (!voice.beats.length) continue;
        const duration = voice.beats.reduce(
          (sum, beat) =>
            sum + (beat.graceNote ? 0 : beat.duration[0] / beat.duration[1]),
          0,
        );
        if (Math.abs(duration - signature[0] / signature[1]) > 1e-8)
          throw new Error(
            `${location}: 声部时值 ${duration} 与拍号 ${signature.join("/")} 不符；弱起/自由拍请使用专用生成器`,
          );
        for (const beat of voice.beats) {
          const strings = new Set<number>();
          if (beat.tremoloBar || beat.vibratoWithTremoloBar)
            warnings.add(
              "每轨使用单个 MIDI 通道；摇把会影响同轨同时发声的音符，请核对播放。",
            );
          for (const note of beat.notes) {
            if (note.rest || beat.rest) continue;
            const string = note.string ?? 0;
            const open = part.tuning?.[string] ?? 0;
            const pitch = (note.fret ?? NaN) + open;
            if (
              !Number.isInteger(string) ||
              string < 0 ||
              string >= part.strings ||
              !Number.isInteger(pitch) ||
              pitch < 0 ||
              pitch > 127 ||
              note.fret! < 0
            )
              throw new Error(`${location}: 音高或弦号无效`);
            if (part.instrumentId !== 1024 && (part.tuning?.length ?? 0) > 1) {
              if (strings.has(string) || note.fret! > (part.frets ?? 36))
                throw new Error(`${location}: 同弦多音或超出品位范围`);
              strings.add(string);
            }
            if (note.bend || note.slide || note.leftHandVibrato || note.hp)
              warnings.add(
                "每轨使用单个 MIDI 通道；推弦、滑音或颤音需要核对同轨重叠音，独立分弦控制请使用专用生成器。",
              );
            if (!note.tie) soundingNotes++;
          }
        }
      }
    }
  }
  if (!soundingNotes && !options.allowSilence)
    throw new Error("曲谱只有休止，没有可播放音符");
  song.warnings = [...warnings];
  validateSong(song);

  // Match alphaTab MIDI track channels to each track's first JSON part.
  let partIndex = 0;
  for (const track of score.tracks) {
    const channel = song.parts[partIndex].midiChannel!;
    track.playbackInfo.primaryChannel = channel;
    track.playbackInfo.secondaryChannel = channel;
    partIndex += track.staves.length;
  }
  const gp = new exporter.Gp7Exporter().export(score, settings);
  const file = new midi.MidiFile();
  file.format = midi.MidiFileFormat.MultiTrack;
  new midi.MidiFileGenerator(
    score,
    settings,
    new midi.AlphaSynthMidiFileHandler(file, true),
  ).generate();
  const midiBytes = file.toBinary();
  // Derive MIDI duration from the generated event timeline.
  let previousTick = 0;
  let microsecondsPerQuarter = 500_000;
  let durationSeconds = 0;
  for (const event of file.tracks
    .flatMap((track) => track.events)
    .sort((a, b) => a.tick - b.tick)) {
    durationSeconds +=
      (((event.tick - previousTick) / file.division) * microsecondsPerQuarter) /
      1_000_000;
    previousTick = event.tick;
    if (event instanceof midi.TempoChangeEvent)
      microsecondsPerQuarter = event.microSecondsPerQuarterNote;
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0)
    throw new Error("导出 MIDI 的时长无效");
  const report = {
    title: song.title,
    tracks: song.parts.length,
    measures: score.masterBars.length,
    durationSeconds,
    soundingNotes,
    channels: song.parts.map(({ partId, name, instrumentId, midiChannel }) => ({
      partId,
      name,
      instrumentId,
      midiChannel,
    })),
    warnings: song.warnings,
  };
  return { song, gp, midiBytes, report, score };
}
