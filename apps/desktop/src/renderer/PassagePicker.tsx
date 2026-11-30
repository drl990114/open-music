import { useId, useRef, useState, type FormEvent } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ScoreSnapshot } from '../shared/contracts';
import { Input } from './components/ui/input';
import { Button, Dialog, SelectField, type Translate } from './ui';

export function PassagePicker({ score, initial, replacing, t, onClose, onSelect, onSavedFocus }: {
  score: ScoreSnapshot;
  initial?: ScoreContextSelection;
  replacing: boolean;
  t: Translate;
  onClose(): void;
  onSelect(selection: ScoreContextSelection): boolean;
  onSavedFocus(): void;
}) {
  const id = useId();
  const saved = useRef(false);
  const parts = score.song.parts.filter(part => part.measures.length && score.identity?.entities[part.partId]);
  const [partId, setPartId] = useState(initial?.partId ?? parts[0]?.partId);
  const [start, setStart] = useState(String((initial?.startMeasure ?? 0) + 1));
  const [end, setEnd] = useState(String((initial?.endMeasure ?? 0) + 1));
  const part = parts.find(item => item.partId === partId);
  const size = part?.measures.length ?? 0;
  const first = Number(start);
  const last = Number(end);
  const valid = !!part && Number.isInteger(first) && Number.isInteger(last)
    && first >= 1 && last >= first && last <= size && last - first < 1024;
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (valid && part) saved.current = onSelect({ partId: part.partId, startMeasure: first - 1, endMeasure: last - 1 });
  };
  const action = replacing ? t('替换片段', 'Replace passage') : t('添加片段', 'Add passage');
  return <Dialog title={replacing ? t('重新选择片段', 'Reselect passage') : t('选择曲谱片段', 'Choose score passage')} closeLabel={t('关闭', 'Close')} onClose={onClose} onCloseAutoFocus={event => {
    if (!saved.current) return;
    event.preventDefault();
    onSavedFocus();
  }}>
    <form className="om-passage-picker" onSubmit={save}>
      <label htmlFor={id + '-track'}>{t('音轨', 'Track')}</label>
      <SelectField id={id + '-track'} value={partId === undefined ? '' : String(partId)} onValueChange={value => {
        setPartId(Number(value)); setStart('1'); setEnd('1');
      }} options={parts.map(item => ({ value: String(item.partId), label: item.name }))} />
      <div className="om-form-grid">
        <label>{t('起始小节', 'First measure')}<Input aria-describedby={id + '-hint'} type="number" min={1} max={size} step={1} value={start} onChange={event => {
          setStart(event.target.value);
          if (Number(event.target.value) > Number(end)) setEnd(event.target.value);
        }} required /></label>
        <label>{t('结束小节', 'Last measure')}<Input aria-describedby={id + '-hint'} type="number" min={1} max={size} step={1} value={end} onChange={event => setEnd(event.target.value)} required /></label>
      </div>
      <p id={id + '-hint'} className="om-context-help">{size ? t(`此音轨共 ${size} 小节。每个片段最多可选 1,024 小节。`, `This track has ${size} measures. Select up to 1,024 per passage.`) : t('此曲谱没有可添加的片段。', 'This score has no passages to attach.')}</p>
      <div className="om-form-actions"><Button tone="ghost" onClick={onClose}>{t('取消', 'Cancel')}</Button><Button type="submit" tone="primary" disabled={!valid}>{action}</Button></div>
    </form>
  </Dialog>;
}
