import { Pause, Repeat, Square } from 'lucide-react';
import { useMemo, type RefObject } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import { passageDynamics } from '@local-score/engine/document';
import { handleComparisonKey } from '@openmusic/ui';
import type { ScorePassage, ScoreRevision } from '../shared/contracts';
import { dynamicsShiftLabel } from '../shared/localization';
import { practiceTrackLabels } from './workspace/measure-navigation';
import { findScorePassage } from './score-context';
import { Button, type Translate } from './ui';
import { measureRangeLabel } from './workspace-utils';

function dynamicsRange(revision: ScoreRevision, passage: ScorePassage) {
  const selection = findScorePassage(revision, passage);
  if (!selection) return;
  const part = revision.song.parts.find(item => item.partId === selection.partId);
  return part && passageDynamics(part, selection.startMeasure, selection.endMeasure)?.range;
}

export function CandidateChanges({ candidate, base, revision, targets, selected, playing, starting, disabled, onPlay, t, firstButton, versions }: {
  candidate: ScoreRevision;
  base?: ScoreRevision;
  revision: ScoreRevision;
  targets: { id: number; selection?: ScoreContextSelection }[];
  firstButton?: RefObject<HTMLButtonElement | null>;
  versions?: RefObject<HTMLDivElement | null>;
  selected?: number;
  playing?: number;
  starting?: number;
  disabled: boolean;
  onPlay(index: number): void;
  t: Translate;
}) {
  // The direction of the edit stays the same when auditioning the original.
  const dynamics = useMemo(() => {
    if (!candidate.dynamicsShift || !base || candidate.changedPassages?.length !== 1) return;
    const passage = candidate.changedPassages[0]!;
    const from = dynamicsRange(base, passage);
    const to = dynamicsRange(candidate, passage);
    return from && to && from !== to ? `${from} → ${to}` : undefined;
  }, [base, candidate]);
  const passages = useMemo(() => {
    const labels = practiceTrackLabels(revision.song.parts, t);
    const fallback = revision === candidate ? labels : practiceTrackLabels(candidate.song.parts, t);
    return candidate.changedPassages?.flatMap((passage, index) => {
      const current = targets[index]?.selection;
      const selection = current ?? findScorePassage(candidate, passage);
      if (!selection) return [];
      const track = (current ? labels : fallback).get(selection.partId);
      if (!track) return [];
      const label = `${track} · ${measureRangeLabel(selection.startMeasure + 1, selection.endMeasure + 1, t)}`;
      return [{ index, available: !!current, label: current ? label : label + t(' · 仅候选版', ' · Candidate only') }];
    });
  }, [candidate, revision, targets, t]);

  if (!passages?.length) return candidate.changedMeasures?.length
    ? <p className="om-candidate-measures">{t('修改小节', 'Changed measures')}{' · '}{candidate.changedMeasures.map(value => value + 1).join(', ')}</p>
    : null;

  return <div className="om-candidate-changes" role="group" aria-label={t('循环试听修改片段', 'Loop changed passages')}>
    <span>{candidate.dynamicsShift ? dynamicsShiftLabel(candidate.dynamicsShift, t) : t('修改片段', 'Changed passages')}
      {dynamics && ` · ${dynamics}`}</span>
    <div className="om-candidate-passages">
      {passages.map(({ index, label, available }, offset) => {
        const action = !available ? label : starting === index ? t(`取消试听 · ${label}`, `Cancel audition · ${label}`)
          : playing === index ? t(`暂停 ${label}`, `Pause ${label}`) : t(`循环试听 ${label}`, `Loop ${label}`);
        const Icon = starting === index ? Square : playing === index ? Pause : Repeat;
        return <Button key={index} ref={offset === 0 ? firstButton : undefined} size="sm"
          tone={available && selected === index ? 'secondary' : 'ghost'} disabled={disabled || !available} title={available ? action + ' (L)' : action}
          aria-keyshortcuts={available && !disabled ? 'L' : undefined}
          onKeyDown={event => {
            if (disabled || !available) return;
            handleComparisonKey(event, { group: versions?.current, onLoop: () => onPlay(index) });
          }}
          aria-label={action} aria-busy={starting === index || undefined} aria-current={(available && selected === index) || undefined}
          onClick={() => onPlay(index)}>
          {available ? <Icon size={13} aria-hidden="true" /> : null}{label}
        </Button>;
      })}
    </div>
  </div>;
}
