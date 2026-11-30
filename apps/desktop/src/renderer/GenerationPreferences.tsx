import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BAND_INSTRUMENTS, MUSIC_STYLES } from '@local-score/music-generation/presets';
import { Button, Checkbox, SelectField, type Translate } from './ui';

export function musicStyleLabel(styleId: string | undefined, t: Translate) {
  const style = MUSIC_STYLES.find(item => item.id === (styleId ?? 'auto'));
  return style ? t(style.nameZh, style.nameEn) : styleId ?? '';
}

export function instrumentLabel(name: string, t: Translate) {
  const instrument = BAND_INSTRUMENTS.find(item => item.nameZh === name);
  if (instrument) return t(instrument.nameZh, instrument.nameEn);
  if (name === '钢琴') return t('钢琴', 'Piano');
  if (name === '吉他') return t('吉他', 'Guitar');
  return name;
}

export function GenerationPreferences({ styleId, instruments, disabled, visible = true, onStyle, onInstruments, t }: {
  styleId: string; instruments: string[]; disabled: boolean; visible?: boolean;
  onStyle(value: string): void; onInstruments(value: string[]): void; t: Translate;
}) {
  const style = MUSIC_STYLES.find(item => item.id === styleId);
  const [extraChoices, setExtraChoices] = useState<string[]>([]);
  const newChoices = instruments.filter(name => !BAND_INSTRUMENTS.some(item => item.nameZh === name) && !extraChoices.includes(name));
  // Imported and reused instrument names remain available after deselection.
  // A new project remounts this component with its own available names.
  if (newChoices.length) setExtraChoices([...extraChoices, ...newChoices]);
  const choices = [...BAND_INSTRUMENTS.map(item => item.nameZh), ...extraChoices, ...newChoices];
  if (!visible) return null;
  return <div className="om-generation-preferences">
    <div className="om-generation-style"><label htmlFor="composer-style">{t('音乐风格', 'Music style')}</label><SelectField id="composer-style" aria-label={t('音乐风格', 'Music style')} aria-describedby="composer-style-help" aria-invalid={!style || undefined} value={styleId} disabled={disabled} onValueChange={onStyle} options={[
      ...(!style ? [{ value: styleId, label: t('请选择有效风格', 'Choose an available style'), disabled: true }] : []),
      ...MUSIC_STYLES.map(item => ({ value: item.id, label: t(item.nameZh, item.nameEn) })),
    ]} /></div>
    <p id="composer-style-help" className="om-help">{style ? t(style.descriptionZh, style.descriptionEn) : t('已保存的风格不可用，请重新选择。', 'The saved style is unavailable. Choose another style.')}</p>
    <details className="om-generation-instruments">
      <summary><span>{t('本次乐器', 'Instruments')}</span><span>{t(`已选 ${instruments.length} 种`, `${instruments.length} selected`)}</span><ChevronDown size={13} aria-hidden="true" /><small>{instruments.length ? instruments.map(name => instrumentLabel(name, t)).join(' · ') : t('请至少选择一种乐器', 'Choose at least one instrument')}</small></summary>
      <div className="om-generation-instrument-list" role="group" aria-label={t('本次使用的乐器', 'Instruments for this piece')}>
        {choices.map(name => <label className="om-check" key={name}><Checkbox checked={instruments.includes(name)} disabled={disabled || (!instruments.includes(name) && instruments.length >= 16)} onCheckedChange={checked => onInstruments(checked ? [...instruments, name] : instruments.filter(value => value !== name))} aria-label={instrumentLabel(name, t)} />{instrumentLabel(name, t)}</label>)}
      </div>
      <div className="om-generation-instrument-actions"><span>{t('每种乐器对应一个声部，可在段落中休止。', 'Each instrument gets a part, with room to rest.')}</span><Button tone="ghost" disabled={disabled || !instruments.length} onClick={() => onInstruments([])}>{t('清空', 'Clear')}</Button></div>
    </details>
  </div>;
}
