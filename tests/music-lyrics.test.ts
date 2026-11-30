import { describe, expect, it } from 'vitest';
import { activeLyricLine, parseLrc, parseSubmittedLyrics } from '../apps/desktop/src/renderer/music-lyrics';

describe('recording lyrics helpers', () => {
  it('shows submitted lyric lines without section cues', () => {
    expect(parseSubmittedLyrics('\ufeff[Verse]\r\n 晚风穿过空站台  \r\n\r\n[Chorus] [Repeat]\n一盏路灯等我来'))
      .toEqual([{ text: '晚风穿过空站台' }, { text: '一盏路灯等我来' }]);
  });

  it('sorts repeated timestamps, applies the global offset and deduplicates same-time text', () => {
    expect(parseLrc([
      '\ufeff[ti:晚风过站]',
      '[OFFSET:+250]',
      '[00:04.500][00:01.20]晚风穿过空站台',
      '[00:01.20]晚风穿过空站台',
      '[00:01.200]The last train',
      '[00:02.50]',
      '[00:03.50]',
    ].join('\r\n'))).toEqual([
      { text: '晚风穿过空站台 / The last train', startMs: 1450, endMs: 2750 },
      { text: '晚风穿过空站台', startMs: 4750 },
    ]);
  });

  it('keeps the first lyric in range after an early offset', () => {
    expect(parseLrc('[offset:-500]\n[00:00.10]前奏过后\n[00:00.500]\n[00:01.00]下一句')).toEqual([
      { text: '前奏过后', startMs: 0 },
      { text: '下一句', startMs: 500 },
    ]);
  });

  it('ignores metadata and markers when no timed lyric is present', () => {
    expect(parseLrc('[ar:YuE2]\n[00:01.500]\n没有时间标记')).toEqual([]);
  });

  it('highlights no line during lead-in, explicit gaps and at recording end', () => {
    const lines = [
      { text: '还没打点' },
      { text: '第一句', startMs: 1000, endMs: 1200 },
      { text: '未同步' },
      { text: '第二句', startMs: 2000 },
    ];
    expect(activeLyricLine(lines, 999, 3000)).toBe(-1);
    expect(activeLyricLine(lines, 1000, 3000)).toBe(1);
    expect(activeLyricLine(lines, 1200, 3000)).toBe(-1);
    expect(activeLyricLine(lines, 2000, 3000)).toBe(3);
    expect(activeLyricLine(lines, 2999, 3000)).toBe(3);
    expect(activeLyricLine(lines, 3000, 3000)).toBe(-1);
    expect(activeLyricLine(lines, Number.NaN)).toBe(-1);
  });
});
