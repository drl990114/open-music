import { useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { AudioLines } from 'lucide-react';
import type { ScoreContextSelection } from '@local-score/engine';
import { passageDynamics } from '@local-score/engine/document';
import type { RawPart } from '@local-score/engine/model';
import { DYNAMICS_SHIFTS, MAX_PASSAGE_MEASURES, type DynamicsShift } from '../../shared/contracts';
import { dynamicsShiftLabel } from '../../shared/localization';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Button, type Translate } from '../ui';

export function PassageDynamics({ ref, part, selection, disabled, onAdjust, onFocusScore, t }: {
  ref: Ref<() => boolean>;
  part?: RawPart;
  selection: ScoreContextSelection;
  disabled: boolean;
  onAdjust(steps: DynamicsShift): void;
  onFocusScore(): boolean;
  t: Translate;
}) {
  const [open, setOpen] = useState<'score' | 'trigger' | false>(false);
  const restoreScore = useRef(false);
  useImperativeHandle(ref, () => () => {
    if (disabled) return false;
    setOpen('score');
    return true;
  }, [disabled]);
  const hintId = useId();
  const { startMeasure, endMeasure } = selection;
  const tooLong = endMeasure - startMeasure + 1 > MAX_PASSAGE_MEASURES;
  const preview = useMemo(() => open && !tooLong && part
    ? passageDynamics(part, startMeasure, endMeasure) : undefined,
  [open, tooLong, part, startMeasure, endMeasure]);
  const label = t('调整力度', 'Adjust dynamics');
  const hint = tooLong ? t('请将片段缩短至 1,024 小节以内。', 'Select up to 1,024 measures.')
    : !preview ? t('这里没有可调整的起音。', 'No note attacks in this passage.')
      : t('先试听候选，再决定是否采用。', 'Preview before applying.');
  return <DropdownMenu open={!!open} onOpenChange={next => setOpen(next && 'trigger')}>
    <DropdownMenuTrigger asChild>
      <Button tone="ghost" size="sm" className="om-passage-dynamics" disabled={disabled}
        title={label + ' (D)'} aria-label={label} aria-keyshortcuts="D">
        <AudioLines size={15} aria-hidden="true" /><span>{t('力度', 'Dynamics')}</span>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label={label} aria-describedby={hintId}
      onEscapeKeyDown={event => {
        if (event.isComposing || event.keyCode === 229) event.preventDefault();
        else restoreScore.current = open === 'score';
      }}
      onCloseAutoFocus={event => {
        if (restoreScore.current && onFocusScore()) event.preventDefault();
        restoreScore.current = false;
      }}>
      {preview ? <p className="px-3 py-1 text-[length:var(--om-type-caption)] text-[var(--muted)]">
        {t(`${preview.count} 个音符`, `${preview.count} ${preview.count === 1 ? 'note' : 'notes'}`)} · {preview.range}
      </p> : null}
      {DYNAMICS_SHIFTS.map(steps => {
        const target = preview?.target(steps);
        const description = target?.changed ? t(`调整 ${target.changed} 个音符，力度 ${target.range}`,
          `${target.changed} ${target.changed === 1 ? 'note' : 'notes'} to ${target.range}`) : undefined;
        return <DropdownMenuItem key={steps} disabled={disabled || !target?.changed} onSelect={() => onAdjust(steps)}
          aria-description={description} title={description}>
          <span className="w-6 text-[var(--muted)] tabular-nums" aria-hidden="true">{steps > 0 ? '+' : '−'}{Math.abs(steps)}</span>
          {dynamicsShiftLabel(steps, t)}
          {target?.changed ? <span className="ms-auto text-[var(--muted)]" aria-hidden="true">→ {target.range}</span> : null}
        </DropdownMenuItem>;
      })}
      <DropdownMenuSeparator />
      <p id={hintId} className="px-3 py-2 text-[length:var(--om-type-caption)] text-[var(--muted)]">{hint}</p>
    </DropdownMenuContent>
  </DropdownMenu>;
}
