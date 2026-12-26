import type { PlayerState } from '@local-score/engine';
import type { ScoreRevision, ScoreSnapshot } from '../shared/contracts';

export function snapshotOf(state: PlayerState): ScoreSnapshot | undefined {
  if (!state.song || !state.editor) return undefined;
  return structuredClone({ song: state.song, identity: state.documentIdentity,
    editorRevision: state.editor.revision, selection: state.editor.selection }) as ScoreSnapshot;
}

export function currentRevision(revisions: ScoreRevision[], id?: string): ScoreRevision | undefined {
  return revisions.find(revision => revision.id === id);
}

/** Coalesce keystrokes without allowing an older save to finish after a newer one. */
export class SaveQueue<T> {
  private pending?: T;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  constructor(private readonly save: (snapshot: T) => Promise<void>,
    private readonly onError: (error: unknown) => void, private readonly delay = 550) {}
  enqueue(snapshot: T, options?: { immutable: boolean }) {
    this.pending = options?.immutable ? snapshot : structuredClone(snapshot);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.flush().catch(this.onError); }, this.delay);
  }
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.running) { await this.running; return this.flush(); }
    if (this.pending === undefined) return;
    const next = this.pending;
    this.pending = undefined;
    this.running = this.save(next).catch(error => {
      // A newer full snapshot supersedes this failure. Drain it before any
      // waiter can leave the workspace, even if its debounce timer already fired.
      if (this.pending !== undefined) return;
      this.pending = next;
      throw error;
    });
    try { await this.running; } finally { this.running = undefined; }
    if (this.pending !== undefined) await this.flush();
  }
  dispose() { if (this.timer) clearTimeout(this.timer); this.timer = undefined; }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
