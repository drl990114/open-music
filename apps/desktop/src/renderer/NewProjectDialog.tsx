import { AudioLines, Guitar, Piano } from 'lucide-react';
import { localizeDiagnostic } from '../shared/localization';
import type { TemplateId } from '../shared/contracts';
import { HOME_BRIEF_LIMIT } from './home-library';
import { Button, Dialog, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';

export function NewProjectDialog({ template, title, constraints, busy, error, t, onTitle, onConstraints, onClose, onCreate }: {
  template: TemplateId; title: string; constraints: string; busy: boolean; error: string; t: Translate;
  onTemplate(value: TemplateId): void; onTitle(value: string): void; onConstraints(value: string): void; onClose(): void; onCreate(): void;
}) {
  const valid = title.trim().length <= 160 && constraints.length <= HOME_BRIEF_LIMIT;
  const Instrument = template === 'piano' ? Piano : template === 'guitar' ? Guitar : AudioLines;
  const templatePreview = template === 'piano' ? t('单轨钢琴', 'Solo piano') : template === 'guitar' ? t('单轨六弦吉他', 'Six-string guitar')
    : t('乐队 · 主音吉他、节奏吉他、贝斯和鼓', 'Band with lead guitar, rhythm guitar, bass and drums');
  const nameLabel = t('作品名称', 'Project name');
  const briefLabel = t('创作说明（可选）', 'Creative brief (optional)');
  return <Dialog className="om-create-dialog" scrollBody={false} closeLabel={t('关闭', 'Close')} title={t('新建作品', 'New project')}
    description={t('名称和创作说明都可以稍后修改。', 'You can change the name and brief later.')}
    onClose={onClose} closeDisabled={busy}>
    <form aria-busy={busy} onSubmit={event => { event.preventDefault(); if (valid && !busy) onCreate(); }}>
      <div className="om-create-scroll">
        <fieldset disabled={busy} className="om-creation-fields">
          <label className="om-field">
            <span>{nameLabel}<small id="new-title-help">{title.length} / 160</small></span>
            <Input autoFocus aria-label={nameLabel} value={title} maxLength={160} onChange={event => onTitle(event.target.value)}
              placeholder={t('留空使用“未命名作品”', 'Leave blank for “Untitled piece”')} aria-describedby="new-title-help" />
          </label>
          <label className="om-field">
            <span>{briefLabel}<small id="new-brief-help">{constraints.length.toLocaleString()} / 16,000</small></span>
            <Textarea rows={4} aria-label={briefLabel} value={constraints}
              onChange={event => onConstraints(event.target.value)} aria-describedby="new-brief-help new-brief-next"
              aria-invalid={constraints.length > HOME_BRIEF_LIMIT || undefined}
              placeholder={t('写下风格、情绪、调性或演奏难度…', 'Describe the style, mood, key or playing difficulty…')} />
          </label>
        </fieldset>
        <div className="om-create-next">
          <strong className="om-template-preview"><Instrument size={16} aria-hidden="true" />{templatePreview}</strong>
          <p id="new-brief-next">{t('可以直接打开空白曲谱，也可以在助手里调整乐器和风格。发送说明后，第一版曲谱会自动打开供你试听。', 'Open a blank score or adjust the instruments and style in the assistant. Send your brief to hear the first draft.')}</p>
          {constraints.length > HOME_BRIEF_LIMIT
            ? <p className="om-error" role="alert">{t('请将创作说明精简至 16,000 个字符以内。', 'Shorten the brief to 16,000 characters or fewer.')}</p>
            : constraints.length > 8000 && <p className="om-create-warning" role="status">{t('创作说明会完整保留。发送对话请求前，请将草稿精简到 8,000 个字符以内。', 'The full brief is saved with the project. Shorten the message draft to 8,000 characters before sending it.')}</p>}
        </div>
      </div>
      {error && <p className="om-error" role="alert">{localizeDiagnostic(error, t)}</p>}
      <div className="om-form-actions">
        <span>{t('暂时关闭后，本次会话仍会保留草稿。', 'Your draft stays in this window until you quit.')}</span>
        <Button tone="ghost" disabled={busy} onClick={onClose}>{t('暂时关闭', 'Close for now')}</Button>
        <Button tone="primary" type="submit" disabled={busy || !valid}>{busy ? t('创建中…', 'Creating…') : t('创建作品', 'Create project')}</Button>
      </div>
    </form>
  </Dialog>;
}
