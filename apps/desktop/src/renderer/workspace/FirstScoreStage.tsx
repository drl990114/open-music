import { Check, FileMusic, Pencil, RotateCcw, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Run } from '../../shared/contracts';
import { instrumentLabel } from '../GenerationPreferences';
import { Button, type Translate } from '../ui';
import { runStage } from '../workspace-utils';

// Decorative two-bar phrase. Each beamed pair moves as one.
function Phrase() {
  return <svg className="om-first-phrase" viewBox="0 0 360 112" fill="currentColor" aria-hidden="true">
    <path className="om-first-staff" d="M0 36H360 M0 46H360 M0 56H360 M0 66H360 M0 76H360 M177 36V76" />
    <g><ellipse cx="51" cy="71" rx="6.3" ry="4.6" transform="rotate(-22 51 71)" /><path d="M56 70V38" /></g>
    <g>
      <ellipse cx="80" cy="61" rx="6.3" ry="4.6" transform="rotate(-22 80 61)" />
      <ellipse cx="99" cy="66" rx="6.3" ry="4.6" transform="rotate(-22 99 66)" />
      <path d="M85 60V28 M104 32V65" /><path d="M84.2 30L104.8 34" strokeWidth="5" />
    </g>
    <g><ellipse cx="126" cy="56" rx="6.3" ry="4.6" transform="rotate(-22 126 56)" /><path d="M121 57V89" /></g>
    <g><ellipse cx="153" cy="46" rx="6.3" ry="4.6" transform="rotate(-22 153 46)" /><path d="M148 47V79" /></g>
    <g><ellipse cx="202" cy="51" rx="6.3" ry="4.6" transform="rotate(-22 202 51)" /><path d="M197 52V84" /></g>
    <g>
      <ellipse cx="232" cy="56" rx="6.3" ry="4.6" transform="rotate(-22 232 56)" />
      <ellipse cx="251" cy="61" rx="6.3" ry="4.6" transform="rotate(-22 251 61)" />
      <path d="M227 57V88 M246 92V62" /><path d="M226.2 86L246.8 90" strokeWidth="5" />
    </g>
    <g><ellipse cx="284" cy="66" rx="5.4" ry="3.8" transform="rotate(-22 284 66)" fill="none" stroke="currentColor" strokeWidth="2.4" /><path d="M289 65V33" /></g>
  </svg>;
}

// Only mark milestones actually reported by the workflow. Calls are a budget,
// and a repair can return to review, so neither is an overall percentage.
const phases = [
  ['plan', 'planning'],
  ['theme', 'themes', 'select'],
  ['compose', 'arrange', 'arrangement'],
  ['review', 'validate', 'repair', 'export', 'publish'],
];

export type PendingComposition = Pick<NonNullable<Run['composition']>, 'durationSeconds' | 'instruments'>;

function Stage({ title, description, active, children }: {
  title: string; description?: string; active?: boolean; children: ReactNode;
}) {
  return <div className={`om-score-state om-first-score${active ? ' is-composing' : ''}`}>
    <Phrase />
    <div>
      <h2 aria-live="polite" aria-atomic="true"><span key={title}>{title}</span></h2>
      {description ? <p>{description}</p> : null}
    </div>
    {children}
  </div>;
}

export function FirstScoreProgress({ stage, composition, t }: {
  stage: string; composition?: PendingComposition; t: Translate;
}) {
  const phase = stage.split(' ')[0]!;
  const opening = phase === 'completed';
  const step = opening ? phases.length : phases.findIndex(values => values.includes(phase));
  const title = opening ? t('正在打开第一版曲谱', 'Opening your first score') : runStage(stage, t);
  const description = composition && [
    t(`目标时长 ${composition.durationSeconds} 秒`, `Target length ${composition.durationSeconds}s`),
    ...composition.instruments.map(name => instrumentLabel(name, t)),
  ].join(' · ');

  return <Stage active={!opening} title={title} description={description}>
    <ol className="om-first-steps" aria-label={t('创作阶段', 'Composition stages')}>
      {[t('结构', 'Plan'), t('主题', 'Theme'), t('编曲', 'Arrange'), t('审阅', 'Review')].map((label, index) =>
        <li key={index} className={step > index ? 'is-done' : undefined} aria-current={step === index ? 'step' : undefined}>
          <span aria-hidden="true">{step > index ? <Check size={11} strokeWidth={3} /> : null}</span>{label}
        </li>)}
    </ol>
  </Stage>;
}

export function FirstScoreStage({ run, starting, hasPrompt, t, onStart, onFocus, onOpenBlank, onImport, onResume, onReview }: {
  run?: Run; starting?: PendingComposition; hasPrompt: boolean; t: Translate;
  onStart?(): void; onFocus(): void; onOpenBlank?(): void; onImport(): void; onResume(run: Run): void; onReview?(): void;
}) {
  if (run?.status === 'created' || run?.status === 'running') {
    return <FirstScoreProgress t={t} stage={run.stage} composition={run.composition} />;
  }
  if (starting) return <FirstScoreProgress t={t} stage="starting" composition={starting} />;

  const stopped = run?.status === 'cancelled' || run?.status === 'failed' || run?.status === 'interrupted';
  const title = stopped ? (run.status === 'failed' ? t('创作未完成', 'Composition failed')
      : run.status === 'cancelled' ? t('创作已停止', 'Composition stopped') : t('创作已中断', 'Composition interrupted'))
    : onReview ? t('第一版曲谱已就绪', 'Your first score is ready')
    : hasPrompt ? t('准备创作', 'Ready to compose') : t('从一个音乐想法开始', 'Start with a musical idea');
  const description = stopped ? t('可以从上次保存的步骤继续，或在创作助手中调整要求。', 'Resume from the last saved step or revise your request in the assistant.')
    : onReview ? undefined
    : hasPrompt ? t('确认助手中的创作要求、风格和乐器。', 'Check the request, style and instruments in the assistant.')
    : t('在创作助手中描述你想听的音乐。', 'Describe the music you want to hear in the assistant.');

  return <Stage title={title} description={description}>
    <div className="om-score-state-actions">
      {stopped ? <Button tone="primary" onClick={() => onResume(run)}><RotateCcw size={15} />{t('继续', 'Resume')}</Button>
        : onReview ? <Button tone="primary" onClick={onReview}><FileMusic size={15} />{t('试听候选', 'Review candidate')}</Button>
        : onStart ? <Button tone="primary" onClick={onStart}><Sparkles size={15} />{t('开始创作', 'Start composing')}</Button>
        : <Button tone="primary" onClick={onFocus}><Pencil size={15} />{hasPrompt ? t('编辑创作要求', 'Edit your request') : t('描述音乐想法', 'Describe your music')}</Button>}
      {onOpenBlank ? <Button tone="ghost" onClick={onOpenBlank}>{t('打开空白曲谱', 'Open blank score')}</Button>
        : <Button onClick={onImport}>{t('导入曲谱', 'Import score')}</Button>}
    </div>
  </Stage>;
}
