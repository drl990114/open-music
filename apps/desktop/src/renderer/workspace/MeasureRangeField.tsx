import type { ReactNode, RefObject } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import { MAX_PASSAGE_MEASURES } from '../../shared/contracts';
import { DropdownMenuItem } from '../components/ui/dropdown-menu';
import { Input } from '../components/ui/input';
import { sameScoreSelection } from '../score-context';
import type { Translate } from '../ui';
import { measureRangeLabel } from '../workspace-utils';

export function MeasureRangeField({ id, field, value, count, invalid, error, readOnly, hint, t, onChange, children }: {
  id: string;
  field: RefObject<HTMLInputElement | null>;
  value: string;
  count: number;
  invalid: boolean;
  error?: string;
  readOnly?: boolean;
  hint: string;
  t: Translate;
  onChange(value: string): void;
  children?: ReactNode;
}) {
  const example = count >= 12 ? '8-12' : count > 1 ? '1-2' : '1';
  const label = t('小节号或范围', 'Measure or range');
  return <>
    <label htmlFor={id + '-measures'}>{label}</label>
    <div className="flex min-w-0 items-center gap-2">
      <Input id={id + '-measures'} ref={field} className="min-w-0 flex-1" readOnly={readOnly}
        placeholder={count === 1 ? '1' : t(`例如 1 或 ${example}`, `e.g. 1 or ${example}`)} autoComplete="off"
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
        }}
        onPaste={event => {
          // Single-line inputs strip line breaks, joining two unrelated numbers.
          if (/[\r\n]/.test(event.clipboardData.getData('text/plain').trim())) event.preventDefault();
        }}
        aria-label={label} aria-invalid={invalid || !!error || undefined} aria-describedby={id + '-hint'} value={value}
        onChange={event => onChange(event.target.value)} />
      {children}
    </div>
    <p id={id + '-hint'} className={(invalid || error) && !readOnly ? 'om-error' : 'om-context-help'} role="status">
      {error ?? (invalid && !readOnly && count > 0
        ? t(`请输入 1–${count} 内的小节号或连续范围，例如 ${example}。`, `Enter a measure or range within 1–${count}, e.g. ${example}.`)
        : hint)}
      {!readOnly && count > MAX_PASSAGE_MEASURES && t(' 每次最多选择 1,024 小节。', ' Select up to 1,024 measures at a time.')}
    </p>
  </>;
}

export function SectionChoices({ sections, current, t, onChoose }: {
  sections: { name: string; selection: ScoreContextSelection }[];
  current?: ScoreContextSelection;
  t: Translate;
  onChoose(selection: ScoreContextSelection): void;
}) {
  return <>{sections.map(({ name, selection }) => {
    const { startMeasure, endMeasure } = selection;
    return <DropdownMenuItem key={startMeasure} textValue={name} aria-current={sameScoreSelection(current, selection) || undefined}
      className="aria-[current=true]:text-[var(--accent)]" disabled={endMeasure - startMeasure >= MAX_PASSAGE_MEASURES}
      onSelect={() => onChoose(selection)}>
      <span className="truncate" title={name}>{name}</span>
      <span className="ml-auto shrink-0 pl-4 text-xs text-[var(--muted)] tabular-nums">{measureRangeLabel(startMeasure + 1, endMeasure + 1, t)}</span>
    </DropdownMenuItem>;
  })}</>;
}
