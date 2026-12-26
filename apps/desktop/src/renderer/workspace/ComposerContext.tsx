import { memo, useId, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, FileMusic, Paperclip, Pause, Pencil, Play, Square, Undo2, X } from 'lucide-react';
import { MAX_CONTEXT_PASSAGES, type ScoreContextAttachment } from '../../shared/contracts';
import { Button, type Translate } from '../ui';
import type { ChatActions } from './useChatActions';
import { measureRangeLabel } from '../workspace-utils';

export function ComposerScope({ count, needsScope, disabled, t, onOpen }: {
  count: number;
  needsScope: boolean;
  disabled: boolean;
  t: Translate;
  onOpen(): void;
}) {
  const add = t('添加片段', 'Add passage');
  const scope = needsScope ? add : count
    ? t(`${count} 个片段`, `${count} ${count === 1 ? 'passage' : 'passages'}`)
    : t('整份曲谱', 'Whole score');
  const full = count >= MAX_CONTEXT_PASSAGES;
  const title = full ? t(`最多添加 ${MAX_CONTEXT_PASSAGES} 个片段`, `Up to ${MAX_CONTEXT_PASSAGES} passages`) : add + ' (⌘ / Ctrl + Shift + G)';
  return <Button tone="ghost" size="sm" className="om-composer-scope" aria-label={add}
    aria-haspopup="dialog" aria-keyshortcuts="Meta+Shift+G Control+Shift+G" title={title} disabled={disabled || full} onClick={onOpen}>
    <Paperclip size={14} aria-hidden="true" />
    <span id="composer-scope" className="om-context-help" aria-live="polite">{scope}</span>
  </Button>;
}

export function DraftUndo({ action, onUndo, disabled, t }: {
  action: 'remove' | 'edit' | 'update' | 'mode' | 'replace'; onUndo(): void; disabled: boolean; t: Translate;
}) {
  const label = {
    remove: t('撤销移除', 'Undo removal'),
    edit: t('撤销片段调整', 'Undo passage change'),
    update: t('撤销片段更新', 'Undo passage update'),
    mode: t('撤销方式切换', 'Undo mode change'),
    replace: t('撤销替换', 'Undo replacement'),
  }[action];
  return <div className="om-draft-replaced" role="status">
    <Button tone="ghost" disabled={disabled} onClick={onUndo}><Undo2 size={13} aria-hidden="true" />{label}</Button>
  </div>;
}

interface AttachmentProps {
  items: ScoreContextAttachment[];
  labels?: ReadonlyMap<string, string>;
  staleIds?: string[];
  refreshableIds?: string[];
  duplicateIds?: string[];
  editable?: boolean;
  canAudition?: boolean;
  playingId?: string;
  startingId?: string;
  disabled?: boolean;
  t: Translate;
  actions: RefObject<ChatActions>;
}

export const ContextAttachments = memo(function ContextAttachments({
  items, labels, staleIds = [], refreshableIds = [], duplicateIds = [], editable, canAudition,
  playingId, startingId, disabled, t, actions,
}: AttachmentProps) {
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState<string>();
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  // Only compact the editable draft. Never hide errors or an active transport.
  const needsReview = (id: string) => staleIds.includes(id) || duplicateIds.includes(id);
  const latest = !editable ? items : items.filter(item => !needsReview(item.id)).slice(-2);
  const recent = !editable ? items : items.filter(item => latest.includes(item) ||
    needsReview(item.id) || playingId === item.id || startingId === item.id || focused === item.id);
  const extra = items.length - recent.length;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return <>
    {extra > 0 ? <Button ref={toggle} tone="ghost" size="sm" className="om-context-disclosure" aria-controls={listId}
      aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <Chevron size={13} aria-hidden="true" />
      {expanded ? t('收起片段', 'Collapse passages')
        : t(`展开其余 ${extra} 个片段`, `Show ${extra} more ${extra === 1 ? 'passage' : 'passages'}`)}
    </Button> : null}
    <ul id={listId} className="om-context-attachments" aria-label={t('已附加的曲谱片段', 'Attached score passages')}
      onKeyDown={event => {
        if (!expanded || !toggle.current || event.key !== 'Escape' || event.defaultPrevented || event.repeat
          || event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        toggle.current.focus();
        setExpanded(false);
      }}>
      {(expanded ? items : recent).map(context => {
        const range = measureRangeLabel(context.startMeasure, context.endMeasure, t);
        const name = labels?.get(context.id) ?? context.label;
        const label = `${name} · ${range}`;
        const stale = needsReview(context.id);
        const unavailable = staleIds.includes(context.id);
        const location = unavailable ? t(`${label} · 需重选`, `${label} · select again`)
          : stale ? t(`${label} · 重复片段`, `${label} · duplicate passage`) : label;
        const starting = startingId === context.id;
        const playing = playingId === context.id;
        const action = starting ? t('取消试听', 'Cancel audition') : playing ? t('暂停片段', 'Pause passage') : t('循环试听片段', 'Loop passage');
        const description = !starting && !playing ? t('按当前混音循环试听所选小节', 'Loop these measures with the current mix') : undefined;
        const Icon = starting ? Square : playing ? Pause : Play;
        return <li className={`om-context-chip ${stale ? 'is-stale' : ''}`} key={context.id}
          onFocus={!expanded && editable ? () => setFocused(context.id) : undefined}
          onBlur={event => {
            if (focused === context.id && !event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
          }}>
          <div className="om-context-chip-row">
            {canAudition && !stale ? <Button tone="ghost" className="om-context-audition" title={description ?? action}
              aria-label={`${action} · ${label}`} aria-description={description}
              aria-busy={starting || undefined} data-playing={playing || undefined}
              disabled={disabled} onClick={() => actions.current.toggleAudition(context.id)}>
              <Icon size={12} fill="currentColor" aria-hidden="true" />
            </Button> : null}
            <Button tone="ghost" className="om-context-locate" aria-label={location} title={unavailable ? t(`${label} · 点击预览来源`, `${label} · Preview source`) : label} onClick={() => actions.current.locateContext(context)}>
              {!canAudition || stale ? <FileMusic size={13} aria-hidden="true" /> : null}
              <span>{name}</span>
              <span>{` · ${range}`}{unavailable ? t(' · 需重选', ' · select again') : stale ? t(' · 重复', ' · duplicate') : ''}</span>
            </Button>
            {!stale && editable ? <Button tone="ghost" aria-haspopup="dialog" title={t('调整片段', 'Edit passage')}
              aria-label={t(`调整片段：${label}`, `Edit passage: ${label}`)} onClick={() => actions.current.editPassage(context.id)}><Pencil size={12} aria-hidden="true" /></Button> : null}
            {editable ? <Button tone="ghost" title={t('移除片段', 'Remove passage')} aria-label={t(`移除片段：${label}`, `Remove passage: ${label}`)} onClick={() => actions.current.removePassage(context.id)}><X size={12} aria-hidden="true" /></Button> : null}
          </div>
          {stale ? <div className="om-context-chip-actions">
            {duplicateIds.includes(context.id) ? <span>{t('当前版已添加此片段，请移除重复引用或重选。', 'Already attached in this version. Remove the duplicate or reselect it.')}</span>
              : editable && refreshableIds.includes(context.id) ? <Button tone="ghost" onClick={() => actions.current.refreshPassages(context.id)}>{t('更新到当前版', 'Update to current version')}</Button> : null}
            {editable ? <Button tone="ghost" aria-haspopup="dialog" onClick={() => actions.current.editPassage(context.id)}>{t('重新选择片段', 'Reselect passage')}</Button> : null}
          </div> : null}
        </li>;
      })}
    </ul>
  </>;
});
