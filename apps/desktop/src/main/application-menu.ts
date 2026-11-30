import type { MenuItemConstructorOptions } from 'electron';
import type { AppSettings } from '../shared/contracts';
import { translatorFor } from '../shared/localization';

export function applicationMenu(language: AppSettings['language'], platform: NodeJS.Platform, emit: (command: 'new-project' | 'import-score') => void): MenuItemConstructorOptions[] {
  const t = translatorFor(language);
  const mac = platform === 'darwin';
  const separator = { type: 'separator' } as const;
  const quit = { role: 'quit', label: t('退出 OpenMusic', 'Quit OpenMusic') } as const;

  return [
    ...(mac ? [{ role: 'appMenu' as const, label: 'OpenMusic', submenu: [
      { role: 'about' as const, label: t('关于 OpenMusic', 'About OpenMusic') },
      separator, { role: 'services' as const, label: t('服务', 'Services') }, separator,
      { role: 'hide' as const, label: t('隐藏 OpenMusic', 'Hide OpenMusic') },
      { role: 'hideOthers' as const, label: t('隐藏其他应用', 'Hide Others') },
      { role: 'unhide' as const, label: t('全部显示', 'Show All') }, separator, quit,
    ] }] : []),
    { label: t('文件', 'File'), submenu: [
      { label: t('新建作品…', 'New Project…'), accelerator: 'CmdOrCtrl+N', click: () => emit('new-project') },
      { label: t('导入曲谱…', 'Import Score…'), accelerator: 'CmdOrCtrl+O', click: () => emit('import-score') },
      ...(mac ? [] : [separator, quit]),
    ] },
    { role: 'editMenu', label: t('编辑', 'Edit'), submenu: [
      { role: 'undo', label: t('撤销', 'Undo') },
      { role: 'redo', label: t('重做', 'Redo') }, separator,
      { role: 'cut', label: t('剪切', 'Cut') },
      { role: 'copy', label: t('复制', 'Copy') },
      { role: 'paste', label: t('粘贴', 'Paste') },
      ...(mac ? [{ role: 'pasteAndMatchStyle' as const, label: t('粘贴并匹配样式', 'Paste and Match Style') }] : []),
      { role: 'delete', label: t('删除', 'Delete') },
      { role: 'selectAll', label: t('全选', 'Select All') },
      ...(mac ? [separator, { label: t('朗读', 'Speech'), submenu: [
        { role: 'startSpeaking' as const, label: t('开始朗读', 'Start Speaking') },
        { role: 'stopSpeaking' as const, label: t('停止朗读', 'Stop Speaking') },
      ] }] : []),
    ] },
    { role: 'viewMenu', label: t('显示', 'View'), submenu: [
      { role: 'reload', label: t('重新加载', 'Reload') },
      { role: 'forceReload', label: t('强制重新加载', 'Force Reload') },
      { role: 'toggleDevTools', label: t('开发者工具', 'Toggle Developer Tools') }, separator,
      { role: 'resetZoom', label: t('实际大小', 'Actual Size') },
      { role: 'zoomIn', label: t('放大', 'Zoom In') },
      { role: 'zoomOut', label: t('缩小', 'Zoom Out') }, separator,
      { role: 'togglefullscreen', label: t('切换全屏', 'Toggle Full Screen') },
    ] },
    { role: 'windowMenu', label: t('窗口', 'Window'), submenu: [
      { role: 'minimize', label: t('最小化', 'Minimize') },
      { role: 'zoom', label: t('缩放', 'Zoom') },
      ...(mac ? [separator, { role: 'front' as const, label: t('全部置于前面', 'Bring All to Front') }] : []),
      { role: 'close', label: t('关闭窗口', 'Close Window') },
    ] },
  ];
}
