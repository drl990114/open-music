import { memo, useMemo, type RefObject } from 'react';
import { FileMusic, Pencil, Plus, Sparkles } from 'lucide-react';
import type { Message, Run, ScoreRevisionSummary } from '../../shared/contracts';
import { localizeGenerationNotice } from '../../shared/localization';
import { Button, type Translate } from '../ui';
import { ContextAttachments } from './ComposerContext';
import type { ChatActions } from './useChatActions';
import { RunCard } from './RunCard';

interface HistoryProps {
  messages: Message[];
  runs: Run[];
  latestRun?: Run;
  revisions: ScoreRevisionSummary[];
  canReusePassages: boolean;
  busy: boolean;
  hasEarlierRuns: boolean;
  loadingRuns: boolean;
  actions: RefObject<ChatActions>;
  t: Translate;
}

type MessageProps = Pick<HistoryProps, 'actions' | 't' | 'busy' | 'canReusePassages'> & {
  message: Message;
  run?: Run;
  candidate: boolean;
};

// One run can report many progress events while the reader is browsing past messages.
const HistoryMessage = memo(function HistoryMessage({ message, run, candidate, canReusePassages, busy, actions, t }: MessageProps) {
  const { revisionId, context, runId } = message;
  const requestId = message.role === 'user' ? runId : undefined;
  const canReuse = canReusePassages && !!context?.length;
  return <article className={`om-message om-message-${message.role}`} data-message-id={message.id}>
    <span className="om-message-author">{message.role === 'user' ? t('你', 'You') : <><Sparkles size={13} aria-hidden="true" />OpenMusic</>}</span>
    <p>{message.role === 'assistant' && runId && run?.kind !== 'ask' ? localizeGenerationNotice(message.text, t) : message.text}</p>
    {context?.length ? <ContextAttachments items={context} t={t} actions={actions} /> : null}
    {requestId || canReuse ? <div className="om-message-actions">
      {canReuse ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => actions.current.reusePassages(context)}>
        <Plus size={13} aria-hidden="true" />{t('沿用片段', 'Reuse passages')}
      </Button> : null}
      {requestId ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => actions.current.reuseRunFromHistory(requestId, run, message)}>
        <Pencil size={13} aria-hidden="true" />{t('编辑这条要求', 'Edit request')}
      </Button> : null}
    </div> : null}
    {revisionId ? <Button size="sm" onClick={() => actions.current.showRevision({ id: revisionId })}>
      <FileMusic size={15} aria-hidden="true" />{candidate ? t('查看候选曲谱', 'Review candidate') : t('查看当时版本', 'View this revision')}
    </Button> : null}
  </article>;
});

export const ConversationHistory = memo(function ConversationHistory({
  messages, runs, latestRun, revisions, canReusePassages, busy, hasEarlierRuns, loadingRuns, actions, t,
}: HistoryProps) {
  const runsById = useMemo(() => new Map(runs.map(run => [run.id, run])), [runs]);
  const candidates = useMemo(() => new Set(revisions.filter(item => item.status === 'candidate').map(item => item.id)), [revisions]);
  const earlier = useMemo(() => runs.filter(run => run.id !== latestRun?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [runs, latestRun?.id]);

  const renderRun = (run: Run, disabled: boolean) =>
    <RunCard key={run.id} run={run} busy={disabled} actions={actions} t={t} />;

  return <>
    {messages.map(message => <HistoryMessage key={message.id} message={message}
      run={message.runId ? runsById.get(message.runId) : undefined}
      candidate={!!message.revisionId && candidates.has(message.revisionId)}
      canReusePassages={canReusePassages} busy={busy} actions={actions} t={t} />)}
    {latestRun ? renderRun(latestRun, busy) : null}
    {earlier.length || hasEarlierRuns ? <details className="om-run-history">
      <summary>{t('更早的创作任务', 'Earlier creation tasks')}</summary>
      {earlier.map(run => renderRun(run, busy || latestRun?.status === 'running' || latestRun?.status === 'created'))}
      {hasEarlierRuns ? <Button className="om-chat-page" tone="ghost" size="sm" disabled={loadingRuns} onClick={() => actions.current.loadRuns()}>
        {t('载入更早任务', 'Load earlier runs')}
      </Button> : null}
    </details> : null}
  </>;
});
