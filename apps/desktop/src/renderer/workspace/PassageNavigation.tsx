import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ScoreContextSelection } from '@local-score/engine';
import { Button, type Translate } from '../ui';
import { measureRangeLabel } from '../workspace-utils';
import { adjacentMeasureRange } from './measure-navigation';

interface Props {
  selection: ScoreContextSelection;
  trackName?: string;
  count: number;
  disabled: boolean;
  t: Translate;
  onMove(selection: ScoreContextSelection, focusScore: boolean): void;
}

export function PassageNavigation({ selection, trackName, count, disabled, t, onMove }: Props) {
  const label = (range: ScoreContextSelection) => measureRangeLabel(range.startMeasure + 1, range.endMeasure + 1, t);
  const step = (direction: -1 | 1) => {
    const target = adjacentMeasureRange(selection, count, direction);
    const action = direction < 0 ? t('上一组小节', 'Previous passage') : t('下一组小节', 'Next passage');
    const available = direction < 0 ? selection.startMeasure : count - selection.endMeasure - 1;
    const length = selection.endMeasure - selection.startMeasure + 1;
    const description = target ? label(target)
      : available > 0 ? t(`仅余 ${available} 小节，不足 ${length} 小节`, `Only ${available} of ${length} measures available`)
      : direction < 0 ? t('已到音轨开头', 'Start of track') : t('已到音轨末尾', 'End of track');
    const key = direction < 0 ? ',' : '.';
    const Icon = direction < 0 ? ChevronLeft : ChevronRight;
    return <Button tone="ghost" size="icon" disabled={disabled || !target} aria-label={action}
      aria-description={description} aria-keyshortcuts={key} title={`${action} · ${description}` + (target ? ` (${key})` : '')}
      onClick={event => {
        if (!target) return;
        // A tabbed button can be activated repeatedly until the next move disables it.
        const atEdge = !adjacentMeasureRange(target, count, direction);
        onMove(target, event.detail > 0 || (atEdge && event.currentTarget.matches(':focus')));
      }}>
      <Icon size={15} aria-hidden="true" />
    </Button>;
  };
  return <div className="om-context-navigation">
    {step(-1)}
    <span className="om-context-range" aria-live="polite" aria-atomic="true">
      <span title={trackName}>{trackName ?? t('当前音轨', 'Current track')}</span>
      <span aria-hidden="true">{' · '}</span>
      <span title={label(selection)}>{label(selection)}</span>
    </span>
    {step(1)}
  </div>;
}
