import { ChevronDown } from 'lucide-react';
import type { SiteLocale } from '../lib/locale';
import styles from './workspace-files.module.css';

const guitarProFiles = ['.gp', '.gp3', '.gp4', '.gp5', '.gpx', '.gp7'].map((extension, index) => (
  <span key={extension}>{index > 0 && ' '}<code>{extension}</code></span>
));

const copy = {
  'zh-CN': {
    title: '本地项目',
    lead: <>曲谱、对话和歌曲保存在项目的 <code>.openmusic</code> 文件夹中。</>,
    summary: '文件格式与版本恢复',
    rows: [
      ['导入曲谱', <>支持 OpenMusic JSON、YuE2 双声部 ABC 和 Guitar Pro（{guitarProFiles}）。</>],
      ['导出曲谱', '导出 Guitar Pro、JSON、MIDI 或器乐 WAV。WAV 按当前混音渲染，附带音源署名。'],
      ['保存歌曲', 'YuE2-Turbo 歌曲可另存为 FLAC。附带 ABC 时，可保存或编辑曲谱。'],
      ['恢复版本', '在「历史」预览旧版。点「恢复」会创建新版本，原有记录都保留。'],
    ],
  },
  en: {
    title: 'Local projects',
    lead: <>Scores, chats and songs stay in your local <code>.openmusic</code> folder.</>,
    summary: 'File formats & version history',
    rows: [
      ['Import a score', <>Import OpenMusic JSON, two-voice YuE2 ABC or Guitar Pro ({guitarProFiles}).</>],
      ['Export a score', 'Export Guitar Pro, JSON, MIDI or instrumental WAV. WAV uses your current mix and includes soundfont credits.'],
      ['Save a song', 'Save a YuE2-Turbo song as FLAC. If the take includes ABC, save or edit its score.'],
      ['Restore a revision', 'Preview a take in History. Restore saves a new revision alongside earlier ones.'],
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
