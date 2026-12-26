import type { PlayerRecordingPlayback } from '@local-score/player-ui';
import type { AudioAsset } from '../shared/contracts';

export type RecordingReference = Pick<AudioAsset, 'id' | 'runId' | 'durationSeconds'>;

/** The local media protocol allows one preview at a time per project. */
export class MusicPreviewSession {
  private active?: { owner: symbol; onReplaced: () => void };
  private requests = Promise.resolve();

  constructor(private readonly projectId: string) {}

  open(owner: symbol, assetId: string, onReplaced: () => void): Promise<string | undefined> {
    const previous = this.active;
    const next = { owner, onReplaced };
    this.active = next;
    if (previous && previous.owner !== owner) previous.onReplaced();
    const request = this.requests.then(async () => {
      if (this.active !== next) return;
      try {
        const url = await window.openMusic.invoke('music.preview', { projectId: this.projectId, assetId });
        if (this.active === next) return url;
      } catch (cause) {
        if (this.active === next) throw cause;
      }
    });
    this.requests = request.then(() => {}, () => {});
    return request;
  }

  release(owner: symbol) {
    if (this.active?.owner !== owner) return;
    this.active = undefined;
    this.requests = this.requests.then(async () => {
      if (!this.active) await window.openMusic.invoke('music.clearPreview', { projectId: this.projectId });
    }).catch(() => {});
  }
}

export class RecordingPlayback implements PlayerRecordingPlayback {
  private readonly owner = Symbol();
  private readonly listeners = new Set<() => void>();
  private source?: RecordingReference;
  private sourceKey?: string;
  private waitingForSource = false;
  private mode: 'recording' | 'score' = 'score';
  private media?: HTMLAudioElement;
  private mediaEvents?: AbortController;
  private position = 0;
  private loading = false;
  private request = 0;

  constructor(private readonly previews: MusicPreviewSession, private readonly pauseScores: () => void, private readonly onMediaError: () => void) {}

  getState() {
    const duration = this.media?.duration;
    return {
      available: !!this.source || this.waitingForSource,
      mode: this.mode,
      playing: !!this.media && !this.media.paused && !this.media.ended,
      starting: this.loading,
      loading: this.loading || this.waitingForSource,
      position: this.position,
      duration: (typeof duration === 'number' && Number.isFinite(duration) ? duration : this.source?.durationSeconds ?? 0) * 1000,
    };
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private notify() { for (const listener of this.listeners) listener(); }

  setSource(key: string | undefined, source: RecordingReference | undefined, waiting = false) {
    const changed = key !== this.sourceKey;
    const hadSource = !!this.source || this.waitingForSource;
    if (!changed && source?.id === this.source?.id && waiting === this.waitingForSource) return;
    this.release();
    this.sourceKey = key;
    this.source = source;
    this.waitingForSource = waiting;
    this.position = 0;
    if (!(source || waiting)) this.mode = 'score';
    else if (changed || !hadSource) this.mode = 'recording';
    if (this.mode === 'recording') this.pauseScores();
    this.notify();
  }

  select(mode: 'recording' | 'score') {
    if (mode === this.mode || mode === 'recording' && (!this.source && !this.waitingForSource)) return;
    this.mode = mode;
    if (mode === 'recording') this.pauseScores();
    else this.release();
    this.notify();
  }

  async play() {
    const source = this.source;
    if (!source || this.mode !== 'recording' || this.loading) return;
    this.pauseScores();
    const request = ++this.request;
    this.loading = true;
    this.notify();
    try {
      let media = this.media;
      if (!media) {
        const url = await this.previews.open(this.owner, source.id, () => { this.resetMedia(); this.notify(); });
        if (!url || request !== this.request) return;
        media = this.createMedia(url);
      }
      if (media.ended || this.position >= this.getState().duration && this.getState().duration > 0) await this.seek(0);
      if (request === this.request) await media.play();
    } catch (cause) {
      if (request !== this.request) return;
      this.release();
      throw cause;
    } finally {
      if (request === this.request) this.loading = false;
      this.notify();
    }
  }

  pause() {
    if (this.loading && !this.media) this.release();
    else {
      this.request++;
      this.loading = false;
      this.media?.pause();
    }
    this.notify();
  }

  async seek(milliseconds: number) {
    const duration = this.getState().duration;
    if (!Number.isFinite(milliseconds)) return;
    this.position = Math.max(0, duration > 0 ? Math.min(milliseconds, duration) : milliseconds);
    if (this.media) this.media.currentTime = this.position / 1000;
    this.notify();
  }

  private release() {
    this.resetMedia();
    this.previews.release(this.owner);
  }

  private resetMedia() {
    this.request++;
    this.loading = false;
    this.mediaEvents?.abort();
    this.mediaEvents = undefined;
    const media = this.media;
    this.media = undefined;
    if (media) {
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
  }

  private createMedia(url: string) {
    const media = new Audio();
    const events = new AbortController();
    this.media = media;
    this.mediaEvents = events;
    if (import.meta.env.DEV) media.crossOrigin = 'anonymous';
    media.addEventListener('loadedmetadata', () => {
      if (this.position > 0 && Number.isFinite(media.duration)) media.currentTime = Math.min(this.position / 1000, media.duration);
      this.notify();
    }, { signal: events.signal });
    media.addEventListener('durationchange', () => this.notify(), { signal: events.signal });
    for (const event of ['timeupdate', 'seeking', 'play', 'pause', 'ended']) {
      media.addEventListener(event, () => {
        if (media.readyState >= 1) this.position = media.currentTime * 1000;
        this.notify();
      }, { signal: events.signal });
    }
    media.addEventListener('error', () => {
      this.release();
      this.notify();
      this.onMediaError();
    }, { signal: events.signal });
    media.src = url;
    if (this.position > 0) media.currentTime = this.position / 1000;
    return media;
  }
}
