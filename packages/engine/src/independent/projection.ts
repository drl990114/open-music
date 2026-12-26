import { model, Settings } from "@coderline/alphatab/core";
import type { ScoreSelection } from "../document.ts";
import { drumString } from "../core/percussion.ts";
import { defaultPlaybackDynamic, dynamicLevel, writtenDynamic } from "../core/dynamics.ts";
import { isPitchedPart, quarterNoteBpm } from "../core/selection.ts";
import type { RawBeat, RawNote, SongDocument } from "../model/score.ts";
import { projectLyrics } from "./lyrics.ts";

export interface ProjectionDiagnostic {
  code: string;
  message: string;
  selection?: ScoreSelection;
  severity: "warning" | "error";
}
export interface ScoreProjection {
  score: model.Score;
  sourceByBeat: Map<number, ScoreSelection>;
  sourceByNote: Map<number, ScoreSelection>;
  beatBySource: Map<string, model.Beat>;
  trackByPart: Map<number, model.Track>;
  diagnostics: ProjectionDiagnostic[];
  hasIndependentDynamics: boolean;
}
export const selectionKey = (
  value: Pick<ScoreSelection, "partId" | "measure" | "voice" | "beat">,
): string => `${value.partId}/${value.measure}/${value.voice}/${value.beat}`;
const text = (value: string | { text: string } | undefined) =>
  typeof value === "string" ? value : value?.text;
const enumValue = <T extends number>(
  values: Record<string, T | string>,
  value: string | undefined,
): T | undefined => {
  if (!value) return undefined;
  const key = Object.keys(values).find(
    (key) => key.toLowerCase() === value.toLowerCase(),
  );
  return key && typeof values[key] === "number"
    ? (values[key] as T)
    : undefined;
};

/** Maps the public interchange vocabulary to alphaTab's documented model. The
 * source remains untouched; model.finish() is confined to this disposable projection. */
export function projectSong(
  song: SongDocument,
  options: { partIds?: readonly number[]; separateVoiceStaves?: boolean; forDisplay?: boolean } = {},
): ScoreProjection {
  const result: ScoreProjection = {
    score: new model.Score(),
    sourceByBeat: new Map(),
    sourceByNote: new Map(),
    beatBySource: new Map(),
    trackByPart: new Map(),
    diagnostics: [],
    hasIndependentDynamics: false,
  };
  const { score, diagnostics } = result;
  const noteDynamics = new Map<model.Note, model.DynamicValue>();
  score.title = song.title;
  score.artist = song.artist;
  const report = (
    code: string,
    message: string,
    selection?: ScoreSelection,
    severity: ProjectionDiagnostic["severity"] = "warning",
  ) => diagnostics.push({ code, message, selection, severity });
  if (!song.parts.length) throw new Error("曲谱至少需要一条音轨");
  const conductor = song.parts[0];
  const measureCount = Math.max(
    ...song.parts.map((part) => part.measures.length),
  );
  let signature: [number, number] = [4, 4];
  for (let index = 0; index < measureCount; index++) {
    const raw =
      conductor.measures[index] ??
      song.parts.find((part) => part.measures[index])!.measures[index];
    signature = raw.signature ?? signature;
    const master = new model.MasterBar();
    master.timeSignatureNumerator = signature[0];
    master.timeSignatureDenominator = signature[1];
    master.isRepeatStart = !!raw.repeatStart;
    master.repeatCount = raw.repeat ?? 0;
    master.alternateEndings = (raw.alternateEnding ?? []).reduce(
      (mask, n) => mask | (1 << (n - 1)),
      0,
    );
    master.isDoubleBar = !!raw.doubleBarline;
    master.isAnacrusis = index === 0 && !!conductor.anacrusis;
    master.tripletFeel =
      enumValue(model.TripletFeel, raw.tripletFeel) ??
      model.TripletFeel.NoTripletFeel;
    if (raw.tripletFeel && !enumValue(model.TripletFeel, raw.tripletFeel))
      report("triplet-feel", `暂未识别摇摆节奏 ${raw.tripletFeel}`);
    if (raw.marker) {
      master.section = new model.Section();
      master.section.text = raw.marker.text;
    }
    score.addMasterBar(master);
  }
  const tempos =
    conductor.automations?.tempo ?? conductor.automations?.tempos ?? [];
  for (const tempo of tempos) {
    const master = score.masterBars[tempo.measure ?? 0];
    if (!master) {
      report("tempo-position", "速度标记超出曲谱范围", undefined, "error");
      continue;
    }
    // Public interchange stores the metronome beat denominator, alphaTab stores quarter BPM.
    const bpm = quarterNoteBpm(tempo);
    const automation = model.Automation.buildTempoAutomation(
      !!tempo.linear,
      tempo.position ?? 0,
      bpm,
      2,
      tempo.visible !== false,
    );
    automation.text = tempo.text ?? "";
    master.tempoAutomations.push(automation);
    if (tempo.ramp || tempo.duration)
      report("tempo-ramp", "渐变速度元数据已保留；按旧格式速度端点阶跃播放");
  }
  for (const raw of conductor.automations?.fermata ?? []) {
    const master = score.masterBars[raw.measure];
    if (!master) {
      report("fermata-position", "延长记号超出曲谱范围", undefined, "error");
      continue;
    }
    const fermata = new model.Fermata();
    fermata.length = raw.length;
    fermata.type =
      enumValue(model.FermataType, raw.type) ?? model.FermataType.Medium;
    master.addFermata(raw.position * master.calculateDuration(), fermata);
  }
  if (!score.masterBars[0]?.tempoAutomations.some((a) => a.ratioPosition === 0))
    score.masterBars[0]?.tempoAutomations.unshift(
      model.Automation.buildTempoAutomation(false, 0, 120, 2),
    );
  for (const part of song.parts.filter(
    (part) => !options.partIds || options.partIds.includes(part.partId),
  )) {
    const track = new model.Track();
    track.name = part.name;
    track.shortName = part.name;
    track.playbackInfo.program =
      part.instrumentId === 1024 ? 0 : part.instrumentId;
    track.playbackInfo.volume = Math.round(
      ((part.midiVolume ?? 100) / 127) * 16,
    );
    // Only file imports store balance as MIDI pan (0–127).
    const midiBalance =
      song.source === "file" && Number.isFinite(part.balance)
        ? Math.max(0, Math.min(127, part.balance!))
        : 64;
    track.playbackInfo.balance = Math.round((midiBalance / 127) * 16);
    track.playbackInfo.primaryChannel =
      part.instrumentId === 1024
        ? 9
        : (part.midiChannel ??
          (score.tracks.length % 15 >= 9
            ? (score.tracks.length % 15) + 1
            : score.tracks.length % 15));
    track.playbackInfo.secondaryChannel = track.playbackInfo.primaryChannel;
    score.addTrack(track);
    result.trackByPart.set(part.partId, track);
    const voiceCount = Math.max(
      1,
      ...part.measures.map((measure) => measure.voices.length),
    );
    if (options.separateVoiceStaves && voiceCount > 1)
      report(
        "separate-voice-staves",
        `${part.name}: 为兼容多声部共享符头排版，各声部分谱显示；原曲谱声部保持不变`,
      );
    // A display-only fallback for alphaTab 1.8.4's shared-notehead layout bug.
    // The source voices retain their original addresses; no source staff is split.
    for (const staffVoice of options.separateVoiceStaves
      ? Array.from({ length: voiceCount }, (_, index) => index)
      : [undefined]) {
      const staff = new model.Staff();
      staff.isPercussion = part.instrumentId === 1024;
      staff.stringTuning = new model.Tuning(
        "",
        staff.isPercussion || isPitchedPart(part)
          ? []
          : (part.tuning ?? []).map(
              (pitch, string) =>
                pitch +
                (part.capoPartial?.strings.includes(string)
                  ? part.capoPartial.fret
                  : 0),
            ),
      );
      staff.capo = part.capo ?? 0;
      staff.transpositionPitch = -(
        (part.transpose?.chromatic ?? 0) +
        (part.transpose?.octave ?? 0) * 12
      );
      staff.showTablature = !staff.isPercussion && staff.tuning.length > 1;
      // alphaTab's written octave for fretted guitars and basses. Only apply
      // this to the view, leaving playback and file projections untouched.
      const guitarOrBass = options.forDisplay && staff.showTablature &&
        part.instrumentId >= 24 && part.instrumentId <= 39;
      if (guitarOrBass && !staff.transpositionPitch)
        staff.displayTranspositionPitch = -12;
      staff.showStandardNotation = true;
      track.addStaff(staff);
      if (part.capoPartial && (staffVoice === undefined || staffVoice === 0))
        report(
          "partial-capo",
          `${part.name}: 分弦变调夹已应用到定弦，谱头以定弦变化表示`,
        );
      const bass = guitarOrBass && part.instrumentId >= 32;
      let clef = part.clef ?? (staff.isPercussion ? "Neutral" : bass ? "F4" : "G2");
      let keySignature = 0,
        minor = false;
      for (let measure = 0; measure < measureCount; measure++) {
        const rawMeasure = part.measures[measure];
        if (
          rawMeasure?.signature &&
          (rawMeasure.signature[0] !==
            score.masterBars[measure].timeSignatureNumerator ||
            rawMeasure.signature[1] !==
              score.masterBars[measure].timeSignatureDenominator)
        )
          report(
            "polymeter",
            `${part.name}: 同小节的音轨拍号不一致`,
            { partId: part.partId, measure, voice: 0, beat: 0, string: 0 },
            "error",
          );
        const bar = new model.Bar();
        clef = rawMeasure?.clef ?? rawMeasure?.keySignature?.clef ?? clef;
        bar.clef = enumValue(model.Clef, clef) ?? model.Clef.G2;
        keySignature =
          rawMeasure?.keySignature?.accidentalCount ?? keySignature;
        minor = rawMeasure?.keySignature
          ? rawMeasure.keySignature.mode === "minor"
          : minor;
        // Imported drum tracks often inherit the band's key signature.
        bar.keySignature = options.forDisplay && staff.isPercussion ? 0 : keySignature;
        bar.keySignatureType = minor
          ? model.KeySignatureType.Minor
          : model.KeySignatureType.Major;
        staff.addBar(bar);
        const voiceIndices =
          staffVoice === undefined
            ? Array.from({ length: voiceCount }, (_, index) => index)
            : [staffVoice];
        voiceIndices.forEach((voiceIndex) => {
          const rawVoice = rawMeasure?.voices[voiceIndex] ?? { beats: [] };
          const voice = new model.Voice();
          bar.addVoice(voice);
          const beats = rawVoice.beats.length ? rawVoice.beats : [undefined];
          let position = 0;
          beats.forEach((raw, beatIndex) => {
            const address: ScoreSelection = {
              partId: part.partId,
              measure,
              voice: voiceIndex,
              beat: beatIndex,
              string: 0,
            };
            const beat = new model.Beat();
            beat.id =
              ((track.index * 3000 + measure) * 4 + voiceIndex) * 500001 +
              beatIndex;
            voice.addBeat(beat);
            if (
              rawMeasure &&
              (voiceIndex < rawMeasure.voices.length ||
                (voiceIndex === 0 && rawMeasure.voices.length === 0))
            ) {
              result.sourceByBeat.set(beat.id, address);
              result.beatBySource.set(selectionKey(address), beat);
            }
            if (!raw) {
              beat.isEmpty = true;
              beat.duration = model.Duration.Whole;
              return;
            }
            const duration = raw.duration[0] / raw.duration[1];
            const type = raw.type || 4;
            beat.duration = type >= 1 ? type : -1 / type;
            beat.dots = raw.dots ?? (raw.dotted ? 1 : 0);
            const baseDuration = (1 / type) * (2 - 1 / 2 ** beat.dots);
            if (raw.tuplet) {
              beat.tupletNumerator = raw.tuplet;
              beat.tupletDenominator = Math.round(
                (duration / baseDuration) * raw.tuplet,
              );
              if (beat.tupletDenominator < 1) beat.tupletDenominator = 1;
            }
            // This explicit public override preserves unusual rational input durations,
            // independent of a notation duration's dotted/tuplet spelling.
            beat.overrideDisplayDuration = duration * 3840;
            beat.graceType =
              raw.graceNote === "onBeat"
                ? model.GraceType.OnBeat
                : raw.graceNote === "beforeBeat"
                  ? model.GraceType.BeforeBeat
                  : model.GraceType.None;
            beat.dynamics = writtenDynamic(raw);
            beat.isPalmMute = !!raw.palmMute;
            beat.isLetRing = !!raw.letRing;
            beat.text = text(raw.text) ?? null;
            beat.slashed = !!raw.slashNotation;
            beat.slap = !!raw.slapping;
            beat.pop = !!raw.popping;
            beat.tap = !!raw.tapping;
            const resting = rawMeasure?.rest || rawVoice.rest || raw.rest;
            beat.deadSlapped = !resting && !!raw.deadSlapped;
            beat.pickStroke =
              raw.pickStroke === "down"
                ? model.PickStroke.Down
                : raw.pickStroke === "up"
                  ? model.PickStroke.Up
                  : model.PickStroke.None;
            beat.vibrato =
              raw.vibratoWithTremoloBar === "wide"
                ? model.VibratoType.Wide
                : raw.vibratoWithTremoloBar
                  ? model.VibratoType.Slight
                  : model.VibratoType.None;
            beat.wahPedal =
              raw.wahwah === "open"
                ? model.WahPedal.Open
                : raw.wahwah === "closed"
                  ? model.WahPedal.Closed
                  : model.WahPedal.None;
            const tremolo =
              raw.tremolo ??
              (raw.notes.every(
                (note) =>
                  JSON.stringify(note.tremolo) ===
                  JSON.stringify(raw.notes[0]?.tremolo),
              )
                ? raw.notes[0]?.tremolo
                : undefined);
            if (tremolo) beat.tremoloSpeed = tremolo[1] / tremolo[0];
            if (raw.tremoloBar)
              for (const point of raw.tremoloBar.points)
                beat.addWhammyBarPoint(
                  new model.BendPoint(
                    point.precisePosition === undefined
                      ? point.position
                      : point.precisePosition * 0.6,
                    point.tone / 50,
                  ),
                );
            if (raw.beamStop)
              beat.beamingMode = model.BeatBeamingMode.ForceSplitToNext;
            if (raw.beamStart && voice.beats.length > 1)
              voice.beats.at(-2)!.beamingMode =
                model.BeatBeamingMode.ForceSplitToNext;
            if (raw.gradualVelocity)
              beat.crescendo = /dim|decres/.test(raw.gradualVelocity)
                ? model.CrescendoType.Decrescendo
                : model.CrescendoType.Crescendo;
            if (raw.golpe)
              beat.golpe =
                raw.golpe === "thumb"
                  ? model.GolpeType.Thumb
                  : model.GolpeType.Finger;
            const stroke = raw.arpeggio ?? raw.brushStroke;
            if (stroke) {
              const up = stroke.direction === "up";
              beat.brushType = raw.arpeggio
                ? up
                  ? model.BrushType.ArpeggioUp
                  : model.BrushType.ArpeggioDown
                : up
                  ? model.BrushType.BrushUp
                  : model.BrushType.BrushDown;
              beat.brushDuration = stroke.duration * 2;
            } else if (raw.upStroke || raw.downStroke) {
              beat.brushType = raw.upStroke
                ? model.BrushType.BrushUp
                : model.BrushType.BrushDown;
              beat.brushDuration = Math.abs(
                raw.upStroke ?? raw.downStroke ?? 0,
              );
            }
            if (raw.hasRasgueado)
              report(
                "rasgueado",
                "轮扫标记已保留；未指定指法的旧格式按普通和弦播放",
                address,
              );
            if (raw.chord) {
              const chord = new model.Chord();
              chord.name = raw.chord.name ?? text(raw.chord.text) ?? "";
              chord.firstFret = raw.chord.firstFret ?? 1;
              chord.strings = (raw.chord.frets ?? []).map((fret) => fret ?? -1);
              chord.showDiagram =
                raw.chord.show !== false && chord.strings.length > 0;
              staff.addChord(selectionKey(address), chord);
              beat.chordId = selectionKey(address);
            }
            if (raw.fermata) {
              const f = new model.Fermata();
              f.length = raw.fermata.length;
              f.type =
                enumValue(model.FermataType, raw.fermata.type) ??
                model.FermataType.Medium;
              beat.fermata = f;
            }
            if (raw.sustainPedal) {
              const p = new model.SustainPedalMarker();
              p.bar = bar;
              p.ratioPosition =
                position /
                (bar.masterBar.timeSignatureNumerator /
                  bar.masterBar.timeSignatureDenominator);
              p.pedalType =
                enumValue(model.SustainPedalMarkerType, raw.sustainPedal) ??
                model.SustainPedalMarkerType.Down;
              bar.sustainPedals.push(p);
            }
            for (const [noteIndex, rawNote] of raw.notes.entries()) {
              if (resting || rawNote.rest) continue;
              const note = new model.Note();
              if (staff.isPercussion)
                note.percussionArticulation = rawNote.fret ?? 38;
              else if (staff.tuning.length) {
                note.string = part.strings - (rawNote.string ?? 0);
                note.fret = rawNote.fret ?? 0;
              } else {
                const pitch = rawNote.fret ?? 60;
                note.octave = Math.floor(pitch / 12);
                note.tone = pitch % 12;
              }
              note.id = beat.id * 33 + beat.notes.length;
              beat.addNote(note);
              mapNote(rawNote, raw, note, report, address);
              if (rawNote.velocity !== undefined) noteDynamics.set(note, note.dynamics);
              result.sourceByNote.set(note.id, {
                ...address,
                string: staff.isPercussion
                  ? drumString(rawNote.fret ?? 38, true)
                  : (rawNote.string ?? 0),
                ...(isPitchedPart(part) ? { note: noteIndex } : {}),
              });
            }
            position += raw.graceNote ? 0 : duration;
          });
        });
        for (const automation of part.trackAutomations?.trackSoundAutomations ??
          []) {
          if (automation.measure !== measure) continue;
          const sound = part.sounds?.[automation.soundId];
          if (!sound) {
            report(
              "instrument-automation",
              "音色自动化引用的音色不存在",
              undefined,
              "error",
            );
            continue;
          }
          const beat = bar.voices[0]?.beats[0];
          if (beat)
            beat.automations.push(
              model.Automation.buildInstrumentAutomation(
                false,
                automation.position,
                sound.instrumentId,
              ),
            );
        }
      }
    }
  }
  score.finish(new Settings());
  // alphaTab finalization inherits beat dynamics; retain explicitly authored
  // per-note dynamics after it has linked ties and other score relationships.
  for (const [note, value] of noteDynamics) {
    if (!note.isTieDestination && value !== note.beat.dynamics) result.hasIndependentDynamics = true;
    note.dynamics = value;
  }
  projectLyrics(song, result.trackByPart);
  return result;
}

function mapNote(
  raw: RawNote,
  beat: RawBeat,
  note: model.Note,
  report: (
    code: string,
    message: string,
    selection?: ScoreSelection,
    severity?: "warning" | "error",
  ) => void,
  address: ScoreSelection,
) {
  note.isTieDestination = !!raw.tie;
  note.isHammerPullOrigin = !!raw.hp;
  note.isGhost = !!raw.ghost;
  note.isDead = !!raw.dead;
  note.isStaccato = !!raw.staccato;
  note.isPalmMute = !!(raw.palmMute ?? beat.palmMute);
  note.isLetRing = !!(raw.letRing ?? beat.letRing);
  note.dynamics = dynamicLevel(raw.velocity, dynamicLevel(beat.velocity ?? defaultPlaybackDynamic));
  note.vibrato =
    raw.wideVibrato || raw.leftHandVibrato === "wide"
      ? model.VibratoType.Wide
      : raw.vibrato || raw.leftHandVibrato
        ? model.VibratoType.Slight
        : model.VibratoType.None;
  note.accentuated =
    raw.accentuated === "heavy" || raw.accentuated === 2
      ? model.AccentuationType.Heavy
      : raw.accentuated
        ? model.AccentuationType.Normal
        : model.AccentuationType.None;
  const slidesOut: Record<string, model.SlideOutType> = {
    legato: model.SlideOutType.Legato,
    shift: model.SlideOutType.Shift,
    upwards: model.SlideOutType.OutUp,
    downwards: model.SlideOutType.OutDown,
  };
  const slidesIn: Record<string, model.SlideInType> = {
    below: model.SlideInType.IntoFromBelow,
    above: model.SlideInType.IntoFromAbove,
  };
  if (raw.slide && slidesOut[raw.slide])
    note.slideOutType = slidesOut[raw.slide];
  else if (raw.slide && slidesIn[raw.slide])
    note.slideInType = slidesIn[raw.slide];
  else if (raw.slide)
    report("slide", `尚未映射滑音 ${raw.slide}`, address, "error");
  if (raw.pickScrape === "up")
    note.slideOutType = model.SlideOutType.PickSlideUp;
  else if (raw.pickScrape === "down")
    note.slideOutType = model.SlideOutType.PickSlideDown;
  else if (raw.pickScrape)
    report(
      "pick-scrape",
      `尚未映射拨片滑音 ${raw.pickScrape}`,
      address,
      "error",
    );
  if (raw.bend)
    for (const point of raw.bend.points)
      note.addBendPoint(
        new model.BendPoint(
          point.precisePosition === undefined
            ? point.position
            : point.precisePosition * 0.6,
          point.tone / 50,
        ),
      );
  const harmonic = raw.harmonic ?? beat.harmonic;
  if (harmonic) {
    note.harmonicType =
      enumValue(model.HarmonicType, harmonic) ?? model.HarmonicType.None;
    note.harmonicValue = raw.harmonicFret ?? raw.fret ?? 12;
    if (!note.harmonicType)
      report("harmonic", `尚未映射泛音 ${harmonic}`, address, "error");
  }
  if (raw.trill) {
    note.trillValue = note.stringTuning + raw.trill.auxiliaryFret;
    note.trillSpeed = raw.trill.speed;
  }
  if (raw.shift)
    report("note-shift", "保留旧格式偏移元数据；原格式播放忽略此字段", address);
  if (
    raw.tremolo &&
    !beat.tremolo &&
    !beat.notes.every(
      (note) => JSON.stringify(note.tremolo) === JSON.stringify(raw.tremolo),
    )
  )
    report(
      "note-tremolo",
      "演奏已保留单音轮拨；谱面暂不显示各音独立轮拨符号",
      address,
    );
}
