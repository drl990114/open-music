import { importer, model, Settings } from '@coderline/alphatab/core';

const unresolvedWarning =
  '此旧版 Guitar Pro 文件的文本编码未能可靠识别，部分文字可能显示异常；音符已导入，原文件未修改。';

/** Text fields only: note bytes and binary padding are not language samples. */
function scoreTexts(score: model.Score): string[] {
  const texts = [
    score.title, score.subTitle, score.artist, score.album, score.words,
    score.music, score.copyright, score.tab, score.instructions, score.notices,
    score.tempoLabel,
  ];
  for (const master of score.masterBars) {
    if (master.section) texts.push(master.section.text, master.section.marker);
    for (const automation of master.tempoAutomations) texts.push(automation.text);
  }
  for (const track of score.tracks) {
    texts.push(track.name ?? '');
    for (const staff of track.staves)
      for (const bar of staff.bars)
        for (const voice of bar.voices)
          for (const beat of voice.beats) {
            texts.push(beat.text ?? '', ...(beat.lyrics ?? []));
            for (const automation of beat.automations) texts.push(automation.text);
          }
  }
  return texts.filter(Boolean);
}

function replacementCount(score: model.Score): number {
  return scoreTexts(score).reduce(
    (count, value) => count + (value.match(/\uFFFD/g)?.length ?? 0), 0,
  );
}

function readWithEncoding(bytes: Uint8Array, encoding: string): model.Score {
  const settings = new Settings();
  settings.importer.encoding = encoding;
  return importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
}

function recoverTextBytes(score: model.Score): Uint8Array[] {
  // Windows-1252 is a reversible single-byte view (unlike UTF-8 replacement
  // characters). Use the runtime's own table, including its C1 mappings.
  const decoder = new TextDecoder('windows-1252');
  const inverse = new Map<string, number>();
  for (let value = 0; value < 256; value++)
    inverse.set(decoder.decode(Uint8Array.of(value)), value);
  const fields: Uint8Array[] = [];
  for (const text of new Set(scoreTexts(score))) {
    const values: number[] = [];
    for (const character of text) {
      const value = inverse.get(character);
      // alphaTab honors BOMs before the encoding override. Such fields may
      // already contain Unicode and cannot be reconstructed from this view.
      if (value === undefined) { values.length = 0; break; }
      values.push(value);
    }
    if (values.length) fields.push(Uint8Array.from(values));
  }
  return fields;
}

function decoderFor(label: string): TextDecoder {
  // Detector aliases which the web Encoding Standard does not name directly.
  const aliases: Record<string, string> = {
    big5hkscs: 'big5', 'big5-hkscs': 'big5', cp932: 'shift_jis', cp949: 'euc-kr',
  };
  return new TextDecoder(aliases[label.toLowerCase()] ?? label, { fatal: true });
}

export async function repairLegacyGuitarProText(
  bytes: Uint8Array,
  score: model.Score,
): Promise<{ score: model.Score; warning?: string }> {
  // GPX/GP7 use Unicode XML. Restrict detection to the length-prefixed GP3–5
  // signature, not a filename extension or a search through binary contents.
  const length = bytes[0];
  if (length > 30 || bytes.length < 31 ||
      !/^FICHIER GUITAR PRO v[345]\.\d{2}$/.test(
        new TextDecoder('ascii').decode(bytes.subarray(1, length + 1)),
      )) return { score };
  const replacements = replacementCount(score);
  if (!replacements) return { score };

  const unchanged = { score, warning: unresolvedWarning };
  try {
    const fields = recoverTextBytes(readWithEncoding(bytes, 'windows-1252'));
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    const validUtf8 = new Map<Uint8Array, string>();
    for (const field of fields) {
      try { validUtf8.set(field, utf8.decode(field)); } catch { /* ANSI field */ }
    }
    // A literal U+FFFD in valid UTF-8 is text, not evidence of the wrong codec.
    if (validUtf8.size === fields.length) return { score };

    const sample: number[] = [];
    for (const field of fields) {
      // Keep complete fields, so the sample never ends inside a multibyte char.
      if (sample.length + field.length + 1 > 65_536) continue;
      sample.push(...field, 10);
    }
    const nonAscii = sample.filter((value) => value >= 128).length;
    if (nonAscii < 4) return unchanged;
    const { detectAll } = await import('jschardet');
    const candidates = detectAll(Uint8Array.from(sample), { minimumThreshold: 0 });
    const best = candidates[0];
    if (!best?.encoding) return unchanged;
    // Short names produce low absolute scores. Only accept these when there is
    // enough distinct evidence and the leading result clearly beats alternatives.
    const strong = best.confidence >= 0.5;
    const shortButDistinct = nonAscii >= 24 && best.confidence >= 0.08 &&
      best.confidence >= (candidates[1]?.confidence ?? 0) * 3;
    if (!strong && !shortButDistinct) return unchanged;
    const decoder = decoderFor(best.encoding);
    for (const field of fields) {
      const decoded = decoder.decode(field); // fatal: every field must be valid
      if (validUtf8.has(field) && validUtf8.get(field) !== decoded) return unchanged;
    }
    const repaired = readWithEncoding(bytes, decoder.encoding);
    if (replacementCount(repaired) >= replacements) return unchanged;
    return {
      score: repaired,
      warning: `此旧版 Guitar Pro 文件的文本编码推测为 ${decoder.encoding}，已重新解码；原文件未修改。`,
    };
  } catch {
    // Detection must never make a structurally valid, playable score unimportable.
    return unchanged;
  }
}
