import { Repeat } from 'lucide-react';
import type { ScoreRevision } from '../shared/contracts';
import { findScorePassage } from './score-context';
import { Button, type Translate } from './ui';
import { measureRangeLabel } from './workspace-utils';

export function CandidateChanges({ candidate, selected, disabled, onPlay, t }: {
  candidate: ScoreRevision;
  selected?: number;
  disabled: boolean;
  onPlay(index: number): void;
  t: Translate;
}) {
  const passages = candidate.changedPassages?.flatMap((passage, index) => {
    const selection = findScorePassage(candidate, passage);
    if (!selection) return [];
    const track = candidate.song.parts.find(part => part.partId === selection.partId);
    if (!track) return [];
    return [{ index, label: `${track.name} · ${measureRangeLabel(selection.startMeasure + 1, selection.endMeasure + 1, t)}` }];
  });

  if (!passages?.length) return candidate.changedMeasures?.length
    ? <p className="om-candidate-measures">{t('修改小节', 'Changed measures')}{' · '}{candidate.changedMeasures.map(value => value + 1).join(', ')}</p>
    : null;

  return <div className="om-candidate-changes" role="group" aria-label={t('循环试听修改片段', 'Loop changed passages')}>
    <span>{t('修改片段', 'Changed passages')}</span>
    <div className="om-candidate-passages">
      {passages.map(({ index, label }) => <Button key={index} size="sm" tone={selected === index ? 'secondary' : 'ghost'} disabled={disabled}
        aria-label={t(`循环试听 ${label}`, `Loop ${label}`)} aria-current={selected === index || undefined} onClick={() => onPlay(index)}>
        <Repeat size={13} aria-hidden="true" />{label}
      </Button>)}
    </div>
  </div>;
}
