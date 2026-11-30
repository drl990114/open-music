import type { CompositionRequest, GenerationResult } from "./schema.ts";
import type { GenerationProgress } from "./workflow.ts";

export type RunStatus =
  "created" | "running" | "completed" | "cancelled" | "interrupted" | "failed";
export interface RunRecord {
  version: 1;
  id: string;
  request: CompositionRequest;
  modelFingerprint: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  progress?: GenerationProgress;
  error?: string;
  result?: GenerationResult;
}
export interface RunUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}
export type RunSnapshot = RunRecord & { usage: RunUsage };

/** Runtime boundary: HTTP never owns background execution or storage. */
export interface MusicRuns {
  create(input: unknown): Promise<RunSnapshot>;
  get(id: string): Promise<RunSnapshot>;
  cancel(id: string): Promise<{ id: string; cancellationRequested: boolean }>;
  resume(id: string): Promise<RunSnapshot>;
  artifact(id: string, name: string): Promise<Uint8Array>;
}

export class MusicRunError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 503;
  constructor(message: string, status: MusicRunError["status"]) {
    super(message);
    this.status = status;
  }
}
