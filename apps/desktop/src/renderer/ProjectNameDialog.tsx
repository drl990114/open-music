import { useRef, useState } from 'react';
import type { Project } from '../shared/contracts';
import { localizeDiagnostic } from '../shared/localization';
import type { ProjectNameAction } from './Home';
import { Input } from './components/ui/input';
import { Button, Dialog, type Translate } from './ui';

export interface ProjectNameRequest {
  project: Project;
  action: ProjectNameAction;
  initialName: string;
  hint?: string;
}

export function ProjectNameDialog({ request, busy, error, t, onClose, onSave }: {
  request: ProjectNameRequest; busy: boolean; error: string; t: Translate;
  onClose(): void; onSave(title: string): void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(request.initialName);
  const copying = request.action === 'duplicate';
  const valid = !!name.trim() && name.trim().length <= 160 && (copying || name.trim() !== request.project.title);
  const source = request.hint ? `${request.project.title} · ${request.hint}` : request.project.title;
  const description = copying
    ? t(`复制“${source}”当前保存的曲谱和创作说明。副本从新版本开始，不包含原录音、对话、历史和导出文件。`,
      `Copy the saved score and brief from “${source}”. The copy starts with a new history and excludes recordings, conversations and exports.`)
    : t(`仅修改“${source}”的作品名称，谱面标题和本地目录保持不变。`,
      `Rename “${source}” in the library. The score title and local directory stay the same.`);
  return <Dialog title={copying ? t('复制作品', 'Duplicate project') : t('重命名作品', 'Rename project')}
    onOpenAutoFocus={event => {
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    }}
    description={description} error={localizeDiagnostic(error, t)} closeLabel={t('关闭', 'Close')} closeDisabled={busy} onClose={onClose}>
    <form aria-busy={busy} onSubmit={event => { event.preventDefault(); if (valid && !busy) onSave(name.trim()); }}>
      <label className="om-field">{t('作品名称', 'Project name')}
        <Input ref={field} required disabled={busy} value={name} maxLength={160}
          onChange={event => setName(event.target.value)} />
      </label>
      <div className="om-form-actions">
        <Button tone="ghost" disabled={busy} onClick={onClose}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" tone="primary" disabled={busy || !valid}>{copying ? t('创建副本', 'Create copy') : t('保存名称', 'Save name')}</Button>
      </div>
    </form>
  </Dialog>;
}
