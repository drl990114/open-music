import { model } from "@coderline/alphatab/core";
import { add, beatDuration, compare, fraction } from "../core/rational.ts";
import type { Fraction, RawPart, SongDocument } from "../model/score.ts";

interface LyricEvent {
  position: Fraction;
  line: number;
  text: string;
}

function lyricLines(part: RawPart) {
  const lines = part.newLyrics ?? [];
  // The extended interchange form keeps its edited lyric in the sixth slot.
  return (lines.length > 5 ? lines.slice(5, 6) : lines).filter((line) =>
    line.text.trim(),
  );
}

function lyricMeasures(part: RawPart): LyricEvent[][] {
  const measures = part.measures.map(() => [] as LyricEvent[]);
  lyricLines(part).forEach((raw, line) => {
    const lyrics = new model.Lyrics();
    // alphaTab owns syllables, hyphens, '+' joins and explicit empty slots.
    // Remove comments first so a section heading cannot consume a sung note.
    lyrics.text = raw.text.replace(/\s*\[[^\]]*\]\s*/g, " ").trim();
    lyrics.finish();
    const startBar = Math.max(0, (raw.offset ?? 1) - 1);
    let chunk = 0;
    for (let measure = startBar; measure < part.measures.length; measure++) {
      let position: Fraction = [0, 1];
      for (const beat of part.measures[measure].voices[0]?.beats ?? []) {
        const sung =
          !beat.rest &&
          !beat.graceNote &&
          beat.notes.some((note) => !note.rest && !note.tie);
        if (sung && chunk < lyrics.chunks.length) {
          const text = lyrics.chunks[chunk++];
          if (text) measures[measure].push({ position, line, text });
        }
        position = add(position, beatDuration(beat));
      }
      if (chunk >= lyrics.chunks.length) break;
    }
  });
  for (const events of measures)
    events.sort((a, b) => compare(a.position, b.position) || a.line - b.line);
  return measures;
}

/** Retain lyric timing from its source voice when displaying an accompaniment.
 * Only the disposable alphaTab beats receive text; the song and notes stay intact. */
export function projectLyrics(
  song: SongDocument,
  tracks: ReadonlyMap<number, model.Track>,
) {
  const sources = song.parts.filter((part) => lyricLines(part).length);
  const vocal =
    sources.find((part) => part.withLyrics) ??
    sources.find((part) =>
      /vocals?|voices?|singing|singer|主唱|人声|ボーカル|보컬|gesang|voix|voce|voz|вокал/iu.test(
        part.name,
      ),
    );
  const prepared = new Map<RawPart, LyricEvent[][]>();
  for (const part of song.parts) {
    const track = tracks.get(part.partId);
    const source = sources.includes(part) ? part : vocal;
    if (!track || !source) continue;
    let measures = prepared.get(source);
    if (!measures) {
      measures = lyricMeasures(source);
      prepared.set(source, measures);
    }
    for (const bar of track.staves[0].bars) {
      const events = measures[bar.index];
      if (!events?.length) continue;
      const rawBeats = part.measures[bar.index]?.voices[0]?.beats ?? [];
      let position: Fraction = [0, 1];
      let next = 0;
      for (const beat of bar.voices[0].beats) {
        const raw = rawBeats[beat.index];
        const duration = raw
          ? beatDuration(raw)
          : fraction(bar.masterBar.calculateDuration(), 3840);
        const end = add(position, duration);
        const lines: string[][] = [];
        while (
          next < events.length &&
          compare(events[next].position, end) < 0
        ) {
          const event = events[next++];
          (lines[event.line] ??= []).push(event.text);
        }
        if (lines.length)
          beat.lyrics = Array.from({ length: lines.length }, (_, line) =>
            (lines[line] ?? []).join(" "),
          );
        position = end;
      }
    }
  }
}
