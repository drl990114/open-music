import { basename, extname } from 'node:path';
import { validateSong } from '@local-score/importers';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { importYue2Abc } from '@local-score/importers/yue2-abc';
import { createScoreSnapshot } from '@local-score/score-tools/edits';
import { SCORE_IMPORT_EXTENSIONS } from '../shared/file-formats.ts';

function readJson(bytes: Uint8Array, fallbackTitle: string) {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('JSON 文件不完整或格式有误。请重新导出曲谱，或选择其他文件。');
  }
  const source = value && typeof value === 'object' && 'song' in value ? value.song : value;
  try {
    const song = validateSong(source);
    if (!source || typeof source !== 'object' || !('title' in source) || typeof source.title !== 'string' || !source.title.trim()) {
      song.title = fallbackTitle;
    }
    return createScoreSnapshot(song);
  } catch {
    throw new Error('JSON 中没有有效的曲谱数据。请选择 OpenMusic 导出的曲谱 JSON 文件。');
  }
}

/** Decode before creating a project. Keep parser failures separate from storage errors. */
export async function readScoreImport(name: string, bytes: Uint8Array) {
  const suffix = extname(name);
  const extension = suffix.slice(1).toLowerCase();
  const fallbackTitle = basename(name, suffix) || basename(name);
  if (extension === 'json') return { snapshot: readJson(bytes, fallbackTitle), origin: 'json' as const };
  if (extension === 'abc') {
    // YuE2 diagnostics carry line numbers and have their own localized messages.
    return { snapshot: createScoreSnapshot(importYue2Abc(bytes, fallbackTitle)), origin: 'abc' as const };
  }
  if (!SCORE_IMPORT_EXTENSIONS.some(value => value === extension)) throw new Error('支持 JSON、Guitar Pro 和 YuE2 ABC 曲谱');
  try {
    const song = validateSong(await importGuitarPro(bytes, { fallbackTitle }));
    return { snapshot: createScoreSnapshot(song), origin: 'gp' as const };
  } catch {
    throw new Error('无法读取 Guitar Pro 曲谱。请检查文件是否完整，或重新导出后再试。');
  }
}
