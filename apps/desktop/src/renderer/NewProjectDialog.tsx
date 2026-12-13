import { localizeDiagnostic } from '../shared/localization';
import type { TemplateId } from '../shared/contracts';
import { Button, Dialog, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';

export function NewProjectDialog({ template, title, constraints, busy, error, t, onTitle, onConstraints, onClose, onCreate }: {
  template: TemplateId; title: string; constraints: string; busy: boolean; error: string; t: Translate;
  onTemplate(value: TemplateId): void; onTitle(value: string): void; onConstraints(value: string): void; onClose(): void; onCreate(): void;
}) {
  const valid = title.trim().length <= 160 && constraints.length <= 16000;
  const templatePreview = template === 'piano' ? t('单轨钢琴，适合旋律与和声草稿。', 'One piano track for melody and harmony sketches.') : template === 'guitar' ? t('单轨六弦吉他，适合和弦与指弹草稿。', 'One six-string guitar track for chord and fingerstyle sketches.') : t('默认提供主音吉他、节奏吉他、贝斯和鼓。用 AI 写谱时，可在创作助手中调整乐器。', 'The blank score starts with lead guitar, rhythm guitar, bass and drums. You can change the instruments in the music assistant when composing with AI.');
  return <Dialog error={localizeDiagnostic(error, t)} closeLabel={t('关闭', 'Close')} title={t('新建作品', 'New project')}
    description={t('填写作品名称和创作说明，创建后可随时修改。', 'Add a project name and a creative brief. You can edit both later.')}
    onClose={onClose} closeDisabled={busy}>
    <form aria-busy={busy} onSubmit={event => { event.preventDefault(); if (valid && !busy) onCreate(); }}>
      <fieldset disabled={busy} className="om-creation-fields">
        <label className="om-field">{t('作品名称', 'Project name')}
          <Input autoFocus aria-label={t('作品名称', 'Project name')} value={title} maxLength={160} onChange={event => onTitle(event.target.value)} placeholder={t('例如：十月的晚风', 'For example: October breeze')} aria-describedby="new-title-help" />
          <small id="new-title-help" className="om-help">{t('留空使用“未命名作品”', 'Leave blank for “Untitled piece”')} · {title.length}/160</small>
        </label>
        <p className="om-template-preview" role="status">{templatePreview}</p>
        <label className="om-field">{t('创作说明（可选）', 'Creative brief (optional)')}
          <Textarea rows={4} aria-label={t('创作说明（可选）', 'Creative brief (optional)')} value={constraints} maxLength={16000} onChange={event => onConstraints(event.target.value)} aria-describedby="new-brief-help" aria-invalid={constraints.length > 16000 || undefined} placeholder={t('风格、情绪、调性、演奏难度…', 'Style, mood, key, playing difficulty…')} />
          <small id="new-brief-help" className={constraints.length > 16000 ? 'om-error' : 'om-help'}>{constraints.length.toLocaleString()} / 16,000 · {t('创作说明随作品保存。对话中的单次请求限 8,000 个字符。', 'The creative brief is saved with your project. Each message to the assistant is limited to 8,000 characters.')}</small>
        </label>
      </fieldset>
      <div className="om-create-next"><strong>{t('创建之后', 'After creating')}</strong><p>{t('创作说明会带入助手。确认风格和乐器后发送，第一版曲谱会自动打开供你试听。也可以自行打开空白曲谱。', 'Your brief goes into the assistant. Choose a style and instruments, then send it. The first score opens for review. You can also open the blank score.')}</p>{constraints.length > 8000 ? <p className="om-help" role="status">{t('创作说明会完整保留。发送对话请求前，请将草稿精简到 8,000 个字符以内。', 'The full brief is saved with the project. Shorten the message draft to 8,000 characters before sending it.')}</p> : null}</div>
      <p className="om-help">{t('暂时关闭会保留填写内容，直到本次应用会话结束。', 'Closing keeps these details for this app session.')}</p>
      <div className="om-form-actions"><Button disabled={busy} onClick={onClose}>{t('暂时关闭', 'Close for now')}</Button><Button tone="primary" type="submit" disabled={busy || !valid}>{busy ? t('创建中…', 'Creating…') : t('创建作品', 'Create project')}</Button></div>
    </form>
  </Dialog>;
}
