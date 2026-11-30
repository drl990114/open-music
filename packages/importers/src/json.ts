import type { SongDocument } from '@local-score/engine/model';

export function validateSong(value: unknown): SongDocument {
  if (!value || typeof value !== 'object')
    throw new Error('文件中没有曲谱对象');
  const song = value as SongDocument;
  if (
    !Array.isArray(song.parts) ||
    !song.parts.length ||
    song.parts.length > 25
  )
    throw new Error('曲谱需要包含 1–25 条音轨');
  const ids = new Set<number>();
  const channels = new Set<number>();
  let count = 0;
  for (const part of song.parts) {
    if (!Number.isInteger(part.partId) || ids.has(part.partId))
      throw new Error('音轨 ID 重复或无效');
    ids.add(part.partId);
    if (part.midiChannel !== undefined) {
      const channel = part.midiChannel;
      if (
        !Number.isInteger(channel) ||
        channel < 0 ||
        channel > 15 ||
        (part.instrumentId === 1024 ? channel !== 9 : channel === 9) ||
        channels.has(channel)
      )
        throw new Error('独立 MIDI 通道无效或重复，鼓轨使用通道 9');
      channels.add(channel);
    }
    if (
      !Array.isArray(part.measures) ||
      !part.measures.length ||
      part.measures.length > 3000
    )
      throw new Error('小节数需要在 1–3000 之间');
    if (
      !Number.isInteger(part.instrumentId) ||
      part.instrumentId < 0 ||
      (part.instrumentId > 127 && part.instrumentId !== 1024)
    )
      throw new Error('不支持的 MIDI 乐器编号');
    if (
      !Number.isInteger(part.strings) ||
      part.strings < 1 ||
      part.strings > 16
    )
      throw new Error('不支持的弦数');
    for (const measure of part.measures) {
      if (!Array.isArray(measure.voices) || measure.voices.length > 4)
        throw new Error('每小节最多支持四个声部');
      for (const voice of measure.voices) {
        if (!Array.isArray(voice.beats))
          throw new Error('声部缺少节拍数据');
        for (const beat of voice.beats) {
          if (
            !Array.isArray(beat.duration) ||
            beat.duration.length !== 2 ||
            !beat.duration.every((v) => Number.isFinite(v) && v > 0) ||
            beat.duration[0] / beat.duration[1] > 32
          )
            throw new Error('音符时值无效');
          if (!Array.isArray(beat.notes) || beat.notes.length > 32)
            throw new Error('和弦数据无效');
          count += beat.notes.length;
          if (count > 500_000) throw new Error('曲谱过大');
        }
      }
    }
  }
  return {
    ...song,
    title: String(song.title || 'Untitled'),
    artist: String(song.artist || ''),
    songId: song.songId ?? 0,
    revisionId: song.revisionId ?? 0,
    defaultTrack: ids.has(song.defaultTrack)
      ? song.defaultTrack
      : song.parts[0].partId,
  };
}

export async function loadFile(
  file: File,
  options: {
    signal?: AbortSignal;
    createWorker?: () => Pick<
      Worker,
      | 'postMessage'
      | 'terminate'
      | 'addEventListener'
      | 'removeEventListener'
    >;
  } = {},
): Promise<SongDocument> {
  if (file.size > 30_000_000) throw new Error('文件不能超过 30 MB');
  options.signal?.throwIfAborted();
  const bytes = await file.arrayBuffer();
  options.signal?.throwIfAborted();
  if (!options.createWorker && typeof Worker === 'undefined') {
    const { decodeFile } = await import('./decode-file');
    return decodeFile(file.name, bytes);
  }
  const worker =
    options.createWorker?.() ??
    new Worker(new URL('./file-worker.ts', import.meta.url), {
      type: 'module',
    });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      worker.removeEventListener('message', message);
      worker.removeEventListener('error', error);
      worker.removeEventListener('messageerror', error);
      worker.terminate();
    };
    const fail = (reason: unknown) => {
      cleanup();
      reject(reason);
    };
    const abort = () =>
      fail(
        options.signal?.reason ??
          new DOMException('导入已取消', 'AbortError'),
      );
    const error = () => fail(new Error('曲谱导入 Worker 失败'));
    const message: EventListener = (event) => {
      const data = (
        event as MessageEvent<{ song?: SongDocument; error?: string }>
      ).data;
      if (data.error || !data.song) {
        fail(new Error(data.error ?? '曲谱导入失败'));
        return;
      }
      cleanup();
      resolve(data.song);
    };
    const timer = setTimeout(
      () => fail(new Error('曲谱导入超时')),
      45_000,
    );
    worker.addEventListener('message', message);
    worker.addEventListener('error', error);
    worker.addEventListener('messageerror', error);
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
      worker.postMessage({ name: file.name, bytes }, [bytes]);
    } catch (reason) {
      fail(reason);
    }
  });
}
