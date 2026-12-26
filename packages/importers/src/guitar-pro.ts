// The core entry does not install alphaTab's unrelated Worker message handlers.
import { importer, model, Settings } from '@coderline/alphatab/core';
import { repairLegacyGuitarProText } from './legacy-encoding.ts';
import type {
  RawBeat,
  RawMeasure,
  RawNote,
  RawPart,
  SongDocument,
  Tempo,
} from '@local-score/engine/model';

function fraction(ticks: number): [number, number] {
  let numerator = Math.max(1, Math.round(ticks)),
    denominator = 3840;
  let a = numerator,
    b = denominator;
  while (b) [a, b] = [b, a % b];
  numerator /= a;
  denominator /= a;
  return [numerator, denominator];
}

export function convertScore(
  score: model.Score,
  fallbackTitle = 'Imported score',
): SongDocument {
  const warnings = new Set<string>();
  const parts: RawPart[] = [];
  for (const track of score.tracks)
    for (const staff of track.staves) {
      const isDrums = staff.isPercussion;
      const tuning = staff.tuning.length ? [...staff.tuning] : [0];
      const mapNote = (note: model.Note): RawNote => {
        // Legacy local exports reference articulation IDs; alphaTex and custom
        // GP drum maps can reference the track table by index instead.
        const articulation =
          track.percussionArticulations.find(
            (item) => item.id === note.percussionArticulation,
          ) ??
          track.percussionArticulations[note.percussionArticulation];
        const result: RawNote = {
          fret: isDrums
            ? (articulation?.outputMidiNumber ?? note.percussionArticulation)
            : note.isStringed
              ? note.fret
              : note.realValue,
          string: isDrums || !note.isStringed ? 0 : tuning.length - note.string,
        };
        if (note.isTieDestination) result.tie = true;
        if (note.isHammerPullOrigin) result.hp = true;
        if (note.isDead) result.dead = true;
        if (note.isGhost) result.ghost = true;
        if (note.isStaccato) result.staccato = true;
        if (note.isPalmMute) result.palmMute = true;
        if (note.isLetRing) result.letRing = true;
        if (note.vibrato)
          result.leftHandVibrato =
            note.vibrato === model.VibratoType.Wide ? 'wide' : 'slight';
        if (note.accentuated)
          result.accentuated =
            note.accentuated === model.AccentuationType.Heavy
              ? 'heavy'
              : 'normal';
        if (note.slideOutType === model.SlideOutType.Legato)
          result.slide = 'legato';
        else if (note.slideOutType === model.SlideOutType.Shift)
          result.slide = 'shift';
        else if (note.slideOutType)
          warnings.add(
            '滑入、滑出和拨片滑音的特殊样式尚未映射；已保留音高与时值。',
          );
        if (note.slideInType)
          warnings.add('滑入装饰尚未映射；已保留音高与时值。');
        if (note.bendPoints?.length) {
          const points = note.bendPoints.map((point) => ({
            position: point.offset,
            tone: point.value * 50,
          }));
          result.bend = {
            tone: Math.max(...points.map((point) => point.tone)),
            points,
          };
        }
        if (note.harmonicType) {
          result.harmonic = [
            '',
            'natural',
            'artificial',
            'pinch',
            'tapped',
            'semi',
            'feedback',
          ][note.harmonicType];
          result.harmonicFret = note.harmonicValue;
        }
        return result;
      };
      const mapBeat = (beat: model.Beat): RawBeat => {
        const result: RawBeat = {
          type: beat.duration > 0 ? beat.duration : 1 / -beat.duration,
          duration: fraction(beat.displayDuration),
          notes:
            beat.isRest || beat.isEmpty
              ? [{ rest: true }]
              : beat.notes.map(mapNote),
          velocity:
            ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'][beat.dynamics] ||
            'mf',
        };
        if (beat.deadSlapped) result.deadSlapped = true;
        else if (beat.isRest || beat.isEmpty) result.rest = true;
        if (beat.dots) result.dots = beat.dots;
        if (beat.hasTuplet) {
          result.tuplet = beat.tupletNumerator;
          result.tupletStart =
            beat.previousBeat?.tupletGroup !== beat.tupletGroup;
          result.tupletStop = beat.nextBeat?.tupletGroup !== beat.tupletGroup;
        }
        if (beat.text) result.text = { text: beat.text };
        const chord = beat.chord;
        if (chord) {
          result.chord = { text: chord.name, ...(chord.strings.length ? {
            frets: chord.strings.map(fret => fret < 0 ? null : fret), firstFret: chord.firstFret, show: chord.showDiagram,
          } : {}) };
        }
        if (beat.isPalmMute) result.palmMute = true;
        if (beat.isLetRing) result.letRing = true;
        if (beat.graceType)
          result.graceNote =
            beat.graceType === model.GraceType.OnBeat ? 'onBeat' : 'beforeBeat';
        if (beat.pickStroke)
          result.pickStroke =
            beat.pickStroke === model.PickStroke.Down ? 'down' : 'up';
        if (beat.tremoloSpeed) result.tremolo = [1, beat.tremoloSpeed];
        if (beat.whammyBarPoints?.length) {
          const points = beat.whammyBarPoints.map((point) => ({
            position: point.offset,
            tone: point.value * 50,
          }));
          result.tremoloBar = {
            points,
            tone: points.reduce(
              (peak, point) =>
                Math.abs(point.tone) > Math.abs(peak) ? point.tone : peak,
              0,
            ),
          };
        }
        if (beat.vibrato)
          result.vibratoWithTremoloBar =
            beat.vibrato === model.VibratoType.Wide ? 'wide' : 'slight';
        if (
          beat.lyrics?.length ||
          chord?.barreFrets.length ||
          beat.fermata ||
          beat.fade ||
          beat.brushType ||
          beat.crescendo
        )
          warnings.add(
            '此文件含歌词、和弦图、延长记号或渐变/扫弦效果，其中部分尚未映射；请对照原文件验收。',
          );
        return result;
      };
      const tempos: Tempo[] = [
        { measure: 0, position: 0, bpm: score.tempo, type: 4 },
      ];
      const measures: RawMeasure[] = staff.bars.map((bar, index) => {
        const master = score.masterBars[index];
        for (const automation of master.tempoAutomations) {
          tempos.push({
            measure: index,
            position: automation.ratioPosition,
            bpm: automation.value,
            type: 4,
          });
          if (automation.isLinear)
            warnings.add('渐变速度按标注位置的离散速度事件导入。');
        }
        const signature: [number, number] = [
          master.timeSignatureNumerator,
          master.timeSignatureDenominator,
        ];
        const result: RawMeasure = {
          signature,
          voices: bar.voices.map((voice) => ({
            beats: voice.beats.filter((beat) => !beat.isEmpty).map(mapBeat),
          })),
          keySignature: {
            accidentalCount: bar.keySignature,
            mode: bar.keySignatureType ? 'minor' : 'major',
            transposeAs: bar.keySignature < 0 ? 'b' : '#',
          },
        };
        if (!result.voices.some((voice) => voice.beats.length))
          result.voices = [
            {
              beats: [
                {
                  type: 1,
                  duration: signature,
                  rest: true,
                  notes: [{ rest: true }],
                },
              ],
            },
          ];
        if (master.isRepeatStart) result.repeatStart = true;
        if (master.isRepeatEnd) result.repeat = master.repeatCount;
        if (master.alternateEndings)
          result.alternateEnding = Array.from(
            { length: 8 },
            (_, i) => i + 1,
          ).filter((i) => master.alternateEndings & (1 << (i - 1)));
        if (master.section)
          result.marker = {
            text: master.section.text || master.section.marker,
          };
        if (master.isAnacrusis || master.tripletFeel || master.isFreeTime)
          warnings.add(
            '此文件含弱起、摇摆节奏或自由拍；其播放解释仍需对照原文件人工验收。',
          );
        if (
          bar.voices.some((voice) =>
            voice.beats.some((beat) =>
              beat.automations.some(
                (automation) => automation.type !== model.AutomationType.Tempo,
              ),
            ),
          )
        )
          warnings.add('音量、声像和乐器自动化尚未映射；使用音轨初始设置。');
        return result;
      });
      parts.push({
        partId: parts.length,
        name:
          track.name + (track.staves.length > 1 ? ` · ${staff.index + 1}` : ''),
        instrumentId: isDrums ? 1024 : track.playbackInfo.program,
        strings: isDrums ? 6 : tuning.length,
        tuning,
        frets: !isDrums && !staff.tuning.length ? 127 : 36,
        capo: staff.capo,
        midiVolume: Math.round((track.playbackInfo.volume / 16) * 127),
        balance: Math.round((track.playbackInfo.balance / 16) * 127),
        measures,
        automations: { tempo: tempos },
      });
    }
  return {
    title: score.title.trim() ? score.title : fallbackTitle,
    artist: score.artist || '',
    songId: 0,
    revisionId: 0,
    defaultTrack: 0,
    parts,
    source: 'file',
    warnings: [...warnings],
  };
}

export interface GuitarProImportOptions {
  /** Overrides automatic legacy text detection; accepts TextDecoder labels. */
  encoding?: string;
  /** Used only when the file's embedded title is empty or whitespace. */
  fallbackTitle?: string;
}

export async function importGuitarPro(
  bytes: Uint8Array,
  options: GuitarProImportOptions = {},
): Promise<SongDocument> {
  const settings = new Settings();
  if (options.encoding !== undefined)
    settings.importer.encoding = new TextDecoder(options.encoding).encoding;
  let score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  let warning: string | undefined;
  if (options.encoding === undefined) {
    const repaired = await repairLegacyGuitarProText(bytes, score);
    score = repaired.score;
    warning = repaired.warning;
  }
  const song = convertScore(score, options.fallbackTitle);
  if (warning) song.warnings!.push(warning);
  return song;
}
