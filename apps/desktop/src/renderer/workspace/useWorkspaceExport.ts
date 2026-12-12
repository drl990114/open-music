import { useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Artifact, ExportFormat, ProjectDetail } from '../../shared/contracts';
import { localizeDiagnostic } from '../../shared/localization';
import type { PlayerHandle } from '../PlayerPane';
import { errorMessage } from '../state';
import type { Translate } from '../ui';

const wavWithCreditsSaved: [string, string] = [
  'WAV 和采样署名文件（.credits.txt）已保存到所选文件夹。',
  'The WAV and its sample credits (.credits.txt) were saved to the selected folder.',
];

interface ExportOptions {
  projectId: string;
  currentIdRef: RefObject<string | undefined>;
  player: RefObject<PlayerHandle | null>;
  setDetail: Dispatch<SetStateAction<ProjectDetail>>;
  setNotice(value: { text: [string, string]; warnings?: string[] }): void;
  perform(action: () => Promise<void>): Promise<void>;
  resetFilters(): void;
  refresh(): Promise<number | undefined>;
  t: Translate;
}

export function useWorkspaceExport({ projectId, currentIdRef, player, setDetail, setNotice, perform, resetFilters, refresh, t }: ExportOptions) {
  const [exportingFormat, setExportingFormat] = useState<ExportFormat>();
  const exportRevision = (format: ExportFormat) => perform(async () => {
    if (!currentIdRef.current) throw new Error(t('没有可导出的版本。', 'No saved revision to export.'));
    setExportingFormat(format);
    try {
      const artifact = await window.openMusic.invoke('exports.create', { projectId, revisionId: currentIdRef.current, format, mix: player.current?.mix() });
      // Register the local artifact before the system save dialog: a failed copy
      // must leave a retryable export visible without regenerating audio.
      setDetail(previous => ({ ...previous, artifacts: [...previous.artifacts.filter(item => item.id !== artifact.id), artifact] }));
      resetFilters();
      let saved: boolean;
      try { saved = await window.openMusic.invoke('exports.saveAs', { projectId, artifactId: artifact.id }); }
      catch (cause) { throw new Error(`${t('导出已生成并保存在项目中，请在“已有导出”中重试另存为。', 'The export was generated and kept in this project. Retry saving from Previous exports.')} ${localizeDiagnostic(errorMessage(cause), t)}`); }
      setNotice({
        text: !saved ? ['已取消另存为。导出文件已保存在作品中。', 'Save As was cancelled. The export is saved in the project.']
          : artifact.credits ? wavWithCreditsSaved : ['文件已导出。', 'File exported.'],
        warnings: artifact.warnings,
      });
      await refresh();
    } finally { setExportingFormat(undefined); }
  });
  const savePreviousExport = (artifact: Artifact) => perform(async () => {
    const saved = await window.openMusic.invoke('exports.saveAs', { projectId, artifactId: artifact.id });
    setNotice({
      text: !saved ? ['已取消另存为，项目中的导出文件仍保留。', 'Save cancelled. The export is still kept in this project.']
        : artifact.credits ? wavWithCreditsSaved : ['文件已另存为。', 'File saved as requested.'],
    });
  });
  return { exportingFormat, exportRevision, savePreviousExport };
}
