import { useRef } from 'react';
import { Dialog, type Translate } from './ui';

export function KeyboardShortcuts({ mac, t, onClose }: { mac: boolean; t: Translate; onClose(): void }) {
  const list = useRef<HTMLDivElement>(null);
  const mod = mac ? '⌘' : 'Ctrl';
  const title = t('键盘快捷键', 'Keyboard shortcuts');
  const groups = [
    {
      title: t('作品库', 'Library'),
      entries: [
        [t('快速切换作品', 'Switch project'), mod, 'K'],
        [t('在侧栏查找作品', 'Find a project in the sidebar'), mod, 'Shift', 'F'],
        [t('后退', 'Back'), mac ? mod : 'Alt', mac ? '[' : '←'],
        [t('前进', 'Forward'), mac ? mod : 'Alt', mac ? ']' : '→'],
        [t('新建作品', 'New project'), mod, 'N'],
        [t('导入曲谱', 'Import score'), mod, 'O'],
      ],
    },
    {
      title: t('当前曲谱', 'Current score'),
      entries: [
        [t('定位小节或范围', 'Go to a measure or range'), mod, 'G'],
        [t('在定位窗口查找书签', 'Find bookmarks in Go to measure'), mod, 'F'],
        [t('在谱面上调整选区', 'Adjust selection on the score'), 'Shift', '← / →'],
        [t('在谱面上清除选区', 'Clear selection on the score'), 'Esc'],
      ],
    },
    {
      title: t('谱面选区（焦点在谱面时）', 'Selected passage when the score has focus'),
      entries: [
        [t('添加到对话', 'Add to conversation'), 'A'],
        [t('循环试听或暂停选区', 'Loop or pause selection'), 'L'],
        [t('调整选区力度', 'Adjust passage dynamics'), 'D'],
        [t('收藏选区', 'Bookmark selection'), 'B'],
        [t('上一组小节', 'Previous passage'), ','],
        [t('下一组小节', 'Next passage'), '.'],
      ],
    },
    {
      title: t('练习速度（焦点在谱面时）', 'Practice speed when the score has focus'),
      entries: [
        [t('减速一档', 'Decrease speed'), '['],
        [t('加速一档', 'Increase speed'), ']'],
        [t('恢复原速', 'Reset to 100%'), '0'],
      ],
    },
    {
      title: t('候选试听（焦点在版本或片段上时）', 'Candidate audition with a version or passage focused'),
      entries: [
        [t('切换原版与候选', 'Compare original and candidate'), '← / →'],
        [t('循环试听或暂停片段', 'Loop or pause passage'), 'L'],
      ],
    },
    {
      title: t('通用', 'General'),
      entries: [
        [t('发送聊天消息', 'Send a chat message'), mod, 'Enter'],
        [t('在聊天框添加曲谱片段', 'Add a passage from the chat input'), mod, 'Shift', 'G'],
        [t('打开设置', 'Open settings'), mod, ','],
        [title, mod, '/'],
      ],
    },
  ];
  return <Dialog title={title} closeLabel={t('关闭', 'Close')} onClose={onClose}
    className="om-shortcuts" scrollBody={false} bodyClassName="flex flex-col"
    onOpenAutoFocus={event => { event.preventDefault(); list.current?.focus(); }}>
    <div ref={list} role="region" aria-label={title} tabIndex={0} className="om-shortcut-list om-dialog-body-scroll">
      {groups.map(group => <section key={group.title}>
        <h3>{group.title}</h3>
        <dl>{group.entries.map(([label, ...keys]) => <div key={label}>
          <dt>{label}</dt>
          <dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
        </div>)}</dl>
      </section>)}
    </div>
  </Dialog>;
}
