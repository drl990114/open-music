import { Lrc } from 'lrc-kit';
import type { MusicLyricLine } from '../shared/contracts';

const sectionTags = /^(?:\[[^[\]]+\]\s*)+$/u;
const inlineWordTime = /<\d+:\d+(?:[.:]\d+)?>/gu;

export function parseSubmittedLyrics(text: string): MusicLyricLine[] {
  const lines = text.split(/\r\n|[\r\n]/u).map(line => line.trim());
  return lines.filter(line => line && !sectionTags.test(line)).map(text => ({ text }));
}

export function parseLrc(text: string): MusicLyricLine[] {
  const parsed = Lrc.parse(text);
  const offsetTag = Object.keys(parsed.info).reverse().find(key => key.toLowerCase() === 'offset');
  const offsetValue = offsetTag && parsed.info[offsetTag];
  const parsedOffset = offsetValue && /^[+-]?\d+$/u.test(offsetValue) ? Number(offsetValue) : 0;
  const offset = Number.isSafeInteger(parsedOffset) ? parsedOffset : 0;
  const byStart = new Map<number, Set<string>>();

  for (const lyric of parsed.lyrics) {
    const adjusted = Math.round(lyric.timestamp * 1000) + offset;
    if (!Number.isSafeInteger(adjusted)) continue;
    const startMs = Math.max(0, adjusted);
    let texts = byStart.get(startMs);
    if (!texts) {
      texts = new Set();
      byStart.set(startMs, texts);
    }
    const text = lyric.content.replace(inlineWordTime, '').trim();
    if (text) texts.add(text);
  }

  const lines: MusicLyricLine[] = [];
  for (const [startMs, texts] of [...byStart].sort(([a], [b]) => a - b)) {
    if (texts.size) lines.push({ text: [...texts].join(' / '), startMs });
    else {
      // LRC writers can use an empty timestamped line to end a phrase.
      const previous = lines.at(-1);
      if (previous && previous.endMs === undefined) previous.endMs = startMs;
    }
  }
  return lines;
}

export function activeLyricLine(lines: MusicLyricLine[], positionMs: number, durationMs?: number): number {
  if (!Number.isFinite(positionMs) || positionMs < 0) return -1;
  if (durationMs !== undefined && durationMs > 0 && positionMs >= durationMs) return -1;

  for (let index = lines.length - 1; index >= 0; index--) {
    const { startMs, endMs } = lines[index];
    if (startMs === undefined || positionMs < startMs) continue;
    return endMs !== undefined && positionMs >= endMs ? -1 : index;
  }
  return -1;
}
