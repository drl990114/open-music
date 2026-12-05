import { ChevronDown } from 'lucide-react';
import type { SiteLocale } from '../lib/locale';
import styles from './workspace-files.module.css';

const guitarProFiles = ['.gp', '.gp3', '.gp4', '.gp5', '.gpx', '.gp7'].map((extension, index) => (
  <span key={extension}>{index > 0 && ' '}<code>{extension}</code></span>
));

const copy = {
  'zh-CN': {
    title: '本地项目',
    lead: <>曲谱、对话和歌曲都保存在这部作品的 <code>.openmusic</code> 文件夹中。</>,
    summary: '文件格式与版本恢复',
    rows: [
      ['导入曲谱', <>在工作台点「导入曲谱」，选择 OpenMusic JSON、YuE2 双声部 ABC 或 Guitar Pro 文件（{guitarProFiles}）。</>],
      ['导出曲谱', '将当前版本导出为 Guitar Pro 或 JSON 继续编辑，或将 MIDI 带入音乐工作站。器乐 WAV 根据当前混音渲染，附带音源署名文件。'],
      ['保存歌曲', 'YuE2-Turbo 生成的人声和伴奏可一起另存为 FLAC。歌曲附带 ABC 时，可另存曲谱，或在桌面端继续编辑。'],
      ['恢复版本', '打开「历史」可预览旧版，点「恢复」会创建一个新版本，早先的记录都保留。'],
    ],
  },
  en: {
    title: 'Local projects',
    lead: <>Each project has a local <code>.openmusic</code> folder for its scores, conversations and songs.</>,
    summary: 'File formats & version history',
    rows: [
      ['Import a score', <>Choose Import score on the home screen, then select an OpenMusic JSON, two-voice YuE2 ABC or Guitar Pro file ({guitarProFiles}).</>],
      ['Export a score', 'Save the current revision as Guitar Pro or JSON for editing, or take MIDI into your DAW. Instrumental WAV renders your mix and includes a soundfont credits file.'],
      ['Save a song', 'Save vocals and accompaniment from YuE2-Turbo together as FLAC. If the take includes ABC, save that score or open it for editing.'],
      ['Restore a revision', 'Open History to preview an earlier take. Choose Restore to save a new revision alongside the earlier ones.'],
    ],
  },
} as const;

export function WorkspaceFiles({ locale }: { locale: SiteLocale }) {
  const text = copy[locale];
  return (
    <section id="features" className="site-container site-section" aria-labelledby="features-title">
      <div className={styles.index}>
        <header className={styles.intro}>
          <h2 id="features-title">{text.title}</h2>
          <p>{text.lead}</p>
        </header>
        <details className={styles.guide}>
          <summary>{text.summary}<ChevronDown size={18} aria-hidden="true" /></summary>
          <dl>
            {text.rows.map(([label, description]) => (
              <div key={label}><dt>{label}</dt><dd>{description}</dd></div>
            ))}
          </dl>
        </details>
      </div>
    </section>
  );
}
