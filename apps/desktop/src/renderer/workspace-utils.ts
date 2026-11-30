import type { ScoreRevision } from '../shared/contracts';
import type { Translate } from './ui';

export function generationValidation(kind: 'compose' | 'edit' | 'ask', duration: number, maxCalls: number, t: Translate): string {
  if (kind === 'compose' && (!Number.isInteger(duration) || duration < 5 || duration > 600)) {
    return t('时长需要填写 5–600 之间的整数秒。', 'Enter a whole duration between 5 and 600 seconds.');
  }
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 256) {
    return t('最多模型调用需要填写 1–256 之间的整数。', 'Enter a whole call limit between 1 and 256.');
  }
  return '';
}

export function clampMeasureRange(start: number, end: number, count: number): [number, number] {
  const maximum = Math.max(1, count);
  const first = Math.min(maximum, Math.max(1, Number.isInteger(start) ? start : 1));
  return [first, Math.min(maximum, Math.max(first, Number.isInteger(end) ? end : first))];
}

export function measureRangeLabel(start: number, end: number, t: Translate): string {
  return start === end ? t(`第 ${start} 小节`, `Measure ${start}`) : t(`${start}–${end} 小节`, `${start}–${end} measures`);
}

export function runStage(stage: string, t: Translate): string {
  const [phase, ...progress] = stage.split(' ');
  const labels: Record<string, [string, string]> = {
    queued: ['等待开始', 'Queued'], starting: ['正在准备', 'Preparing'],
    plan: ['规划结构', 'Planning structure'], planning: ['规划结构', 'Planning structure'],
    compose: ['编写音乐', 'Composing music'], theme: ['创作主题', 'Writing the theme'], themes: ['创作主题', 'Writing themes'], select: ['选择主题', 'Selecting a theme'], validate: ['检查曲谱', 'Checking the score'], export: ['保存候选', 'Saving the candidate'],
    arrange: ['编排声部', 'Arranging parts'], arrangement: ['编排声部', 'Arranging parts'],
    review: ['审阅曲谱', 'Reviewing the score'], repair: ['调整曲谱', 'Refining the score'],
    answering: ['正在理解所选片段', 'Reading the selected music'], answered: ['已回答', 'Answered'],
    publish: ['保存候选', 'Saving the candidate'], completed: ['候选已保存，可以试听', 'Candidate saved and ready to preview'],
    cancelling: ['正在停止', 'Stopping'], cancelled: ['任务已停止，当前作品保留', 'Stopped. Your current score is kept.'],
    interrupted: ['可从已保存的步骤继续', 'Resume from the saved steps'], failed: ['查看原因后重试', 'Review the error before resuming'],
  };
  return [labels[phase!] ? t(...labels[phase!]!) : phase, ...progress].join(' ');
}

export const WORKSPACE_PAGE_SIZE = 20;

export function scoreOverview(snapshot: Pick<ScoreRevision, 'song'>, t: Translate): string {
  const tracks = snapshot.song.parts.length;
  const measures = snapshot.song.parts.reduce((maximum, part) => Math.max(maximum, part.measures.length), 0);
  return t(`${tracks} 音轨 · ${measures} 小节`, `${tracks} track${tracks === 1 ? '' : 's'} · ${measures} measure${measures === 1 ? '' : 's'}`);
}
