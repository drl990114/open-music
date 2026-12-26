import { memo, type RefObject } from 'react';
import type { ChatActions } from './useChatActions';
import { Check, ChevronRight, Clock3, LoaderCircle, Pause, RotateCcw } from 'lucide-react';
import type { Run } from '../../shared/contracts';
import { localizeDiagnostic } from '../../shared/localization';
import { requiredModelRoles } from '../../shared/model-readiness';
import { instrumentLabel, musicStyleLabel } from '../GenerationPreferences';
import { Button, type Translate } from '../ui';
import { runStage } from '../workspace-utils';

interface Props {
  run: Run;
  t: Translate;
  busy: boolean;
  actions: RefObject<ChatActions>;
}

function Usage({ run, t }: Pick<Props, 'run' | 't'>) {
  const modelLabels = { planner: t('规划', 'Planner'), composer: t('作曲', 'Composer'), reviewer: t('审阅', 'Reviewer') };
  return <>
    <label className="om-run-budget">
      {t('模型调用额度', 'Model call budget')}
      <meter min={0} max={Math.max(1, run.maxCalls)} value={Math.min(run.usage.calls, run.maxCalls)} aria-label={t('已用模型调用额度', 'Used model call budget')} />
    </label>
    <small>{run.usage.calls} / {run.maxCalls} {t('次调用', 'calls')} · {run.usage.inputTokens + run.usage.outputTokens} tokens</small>
    {run.modelSnapshot ? <details className="om-run-models">
      <summary>{t('本次使用的模型配置', 'Models used for this run')}</summary>
      <dl>{requiredModelRoles(run.kind).map(role => {
        const model = run.modelSnapshot?.[role];
        return model ? <div key={role}>
          <dt>{modelLabels[role]}</dt>
          <dd>{model.provider} · {model.model}<code>{model.baseURL || t('官方默认接口', 'Official default endpoint')} · {model.mode}</code></dd>
        </div> : null;
      })}</dl>
    </details> : null}
  </>;
}

export const RunCard = memo(function RunCard({ run, t, busy, actions }: Props) {
  const running = run.status === 'running' || run.status === 'created';
  const complete = run.status === 'completed';
  const cancelling = run.stage === 'cancelling';
  const labels: Record<Run['status'], string> = {
    created: t('等待开始', 'Queued'), running: t('正在创作', 'Creating'),
    completed: run.kind === 'ask' ? t('已回答，曲谱保持不变。', 'Answered. The score is unchanged.') : t('创作完成', 'Completed'),
    cancelled: t('已停止', 'Stopped'), interrupted: t('任务中断', 'Interrupted'), failed: t('未能完成', 'Failed'),
  };
  const kind = run.kind === 'compose' ? t('创作新曲', 'Compose') : run.kind === 'ask' ? t('讨论音乐', 'Discuss music') : t('修改曲谱', 'Edit score');
  return <div className="om-run-card" data-complete={complete || undefined}>
    {!complete && <>
      <div>
        <span>{running ? <LoaderCircle className="om-spin" size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}{labels[run.status]}</span>
        {running ? <Button tone="ghost" aria-label={cancelling ? t('正在停止生成', 'Stopping generation') : t('停止生成', 'Stop generation')}
          disabled={busy || cancelling} onClick={() => actions.current.cancelRun(run)}><Pause size={14} /></Button>
          : <Button tone="ghost" disabled={busy} onClick={() => actions.current.resumeRun(run)}><RotateCcw size={14} />{t('继续', 'Resume')}</Button>}
      </div>
      <p role="status">{runStage(run.stage, t)}</p>
    </>}
    <details className="om-run-request">
      <summary>{complete ? <>
        <Check size={14} aria-hidden="true" /><span role="status">{labels[run.status]}</span>
        <span>{kind}</span><ChevronRight size={14} aria-hidden="true" />
      </> : <>{t('查看本次创作要求', 'View this request')} · {kind}</>}</summary>
      <p>{run.prompt}</p>
      {run.composition ? <p className="om-run-composition">
        {musicStyleLabel(run.composition.styleId, t)} · {run.composition.durationSeconds}s<br />
        {run.composition.instruments.map(name => instrumentLabel(name, t)).join(' · ')}
      </p> : null}
      <Button tone="ghost" disabled={busy || running} onClick={() => actions.current.reuseRunFromHistory(run.id, run)}>{t('复用这条要求', 'Reuse this request')}</Button>
      {complete && <Usage run={run} t={t} />}
    </details>
    {run.error ? <p className="om-error">{localizeDiagnostic(run.error, t)}</p> : null}
    {!complete && <Usage run={run} t={t} />}
  </div>;
});
