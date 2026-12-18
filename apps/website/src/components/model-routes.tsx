import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Plus } from 'lucide-react';
import { sitePath, type SiteLocale } from '../lib/locale';
import { workflowScore } from '../lib/workflow-score';
import { exampleTitles, scoreModel, workPage, yue2Song } from '../lib/works';
import { CopyText } from './copy-text';
import styles from './model-routes.module.css';

const songGuide = 'https://github.com/NoizAI/YuE2-Turbo/tree/7c88813bfff9db9127f11c35b9e1b72983ded200#deploy-the-accelerated-service';

const copy = {
  'zh-CN': {
    title: '写谱与配唱',
    introduction: '写练习曲或尝试不同的编曲，接入一个大语言模型就够了。想听听刚写的副歌唱起来怎么样？再用音乐模型试唱。',
    scoreTitle: '用大语言模型写谱', scoreService: '本地 Ollama、LM Studio 或兼容的云端 API',
    scoreExample: '原版吉他分谱', scoreName: exampleTitles.workflow['zh-CN'], scoreParts: '主音吉他与贝斯',
    scoreResult: '描述乐器和节奏，生成可编辑的多轨曲谱。保留喜欢的声部，让模型为其他乐器换个弹法。',
    scoreSetup: '设置与示例',
    scoreFirst: '加载本地模型或准备云端密钥。在「设置 → 模型与密钥」添加连接，再打开作品中的「创作助手」。',
    scoreAction: '看改谱演示',
    songTitle: '用音乐模型给歌词配唱', songService: '自备 YuE2-Turbo 服务与 API Key',
    songExample: '副歌节选', style: '普通话合成器流行 · 女声',
    copyLyrics: '复制歌词', copyStyle: '复制风格', copied: '已复制', copyFailed: '已选中文字，请使用系统复制命令。', styleLabel: '风格',
    songResult: '输入歌词和曲风，听一版带人声和伴奏的歌。可另存为 FLAC，模型返回 ABC 时还能继续编辑曲谱。',
    songSetup: '设置与示例',
    songFirst: '在「设置 → 歌曲生成」填写地址和密钥，测试连接。远程服务需使用 HTTPS。回到作品点「生成歌曲」。',
    songAction: '部署说明',
    songListen: `试听《${yue2Song.notes['zh-CN'].title}》`,
  },
  en: {
    title: 'Music or lyrics first?',
    introduction: 'A language model is enough for exercises and arrangements. Connect a music model to hear how your lyrics sound with a singer.',
    scoreTitle: 'Arrange with an LLM', scoreService: 'Local models via Ollama or LM Studio, or a compatible cloud API',
    scoreExample: 'Original guitar part', scoreName: exampleTitles.workflow.en, scoreParts: 'Lead guitar and bass',
    scoreResult: 'Describe the instruments and rhythm to get an editable multitrack score. Keep the parts you like and try variations on the others.',
    scoreSetup: 'Setup & example',
    scoreFirst: 'Load a local model or get a cloud API key. Connect it in Settings → Models & keys, then open Music assistant in your project.',
    scoreAction: 'See an edit',
    songTitle: 'Set lyrics to music', songService: 'Your own YuE2-Turbo service and API key',
    songExample: 'Chorus excerpt', style: 'Mandarin synth-pop · Female vocals',
    copyLyrics: 'Copy lyrics', copyStyle: 'Copy style', copied: 'Copied', copyFailed: 'Text selected. Use your system’s Copy command.', styleLabel: 'Style',
    songResult: 'Generate vocals and accompaniment from lyrics and a style. Save as FLAC or edit the score if ABC is included.',
    songSetup: 'Setup & example',
    songFirst: 'Enter your URL and key in Settings → Song generation. Use HTTPS for remote services. Test the connection, then choose Generate song in your project.',
    songAction: 'Deployment guide',
    songListen: `Listen to ${yue2Song.notes.en.title}`,
  },
} as const;

type RouteCopy = (typeof copy)[SiteLocale];

function ScorePrint({ text }: { text: RouteCopy }) {
  return <figure className={`${styles.print} ${styles.scorePrint}`}>
    <figcaption className={styles.printCaption}><span>{text.scoreExample} · {scoreModel}</span><span>{workflowScore.tempo} BPM</span></figcaption>
    <p className={styles.workTitle}>{text.scoreName}</p>
    <div className={styles.staff} aria-hidden="true">
      {workflowScore.bars.map(({ chord, before }) => <div key={chord} className={styles.measure}>
        <span>{chord}</span>
        {before.map((pitch, beat) => <i key={beat} style={{ bottom: 5 + pitch * 3 }} />)}
      </div>)}
    </div>
    <p className={styles.printFoot}>{text.scoreParts}<span>{workflowScore.beatsPerBar}/{workflowScore.beatUnit}</span></p>
  </figure>;
}

function LyricPrint({ text }: { text: RouteCopy }) {
  const section = '[Chorus]';
  const lyrics = yue2Song.chorus.join('\n');
  const feedback = { copied: text.copied, failed: text.copyFailed };
  return <figure className={`${styles.print} ${styles.lyricPrint}`}>
    <figcaption className={styles.fieldRow}>
      <span className={styles.fieldLabel}>{text.songExample}</span>
      <CopyText className={styles.copy} targetId="song-example-lyrics" text={section + '\n' + lyrics} labels={{ copy: text.copyLyrics, ...feedback }} />
    </figcaption>
    <blockquote id="song-example-lyrics" className={styles.lyrics}><span lang="en">{section}</span>{'\n'}<span className={styles.verse} lang="zh-CN">{lyrics}</span></blockquote>
    <div className={`${styles.fieldRow} ${styles.styleField}`}>
      <div><p className={styles.fieldLabel}>{text.styleLabel}</p><p id="song-example-style">{text.style}</p></div>
      <CopyText className={styles.copy} targetId="song-example-style" text={text.style} labels={{ copy: text.copyStyle, ...feedback }} />
    </div>
  </figure>;
}

export function ModelRoutes({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const text = copy[locale];
  return <section id="models" className="site-container site-section split-section" aria-labelledby="models-title">
    <div className="section-lead" data-reveal="0">
      <h2 id="models-title">{text.title}</h2>
      <p>{text.introduction}</p>
    </div>
    <div className={styles.routes}>
      {(['score', 'song'] as const).map(mode => {
        const isScore = mode === 'score';
        return <article className={styles.route} data-reveal={isScore ? 35 : 90} key={mode} id={`model-route-${mode}`} tabIndex={-1} aria-labelledby={`model-${mode}-title`}>
          <header className={styles.heading}>
            <h3 id={`model-${mode}-title`}>{isScore ? text.scoreTitle : text.songTitle}</h3>
            <p>{isScore ? text.scoreResult : text.songResult}</p>
            <small>{isScore ? text.scoreService : text.songService}</small>
          </header>
          <details className={styles.setup} id={`setup-${mode}`} data-reading-section="">
            <summary>{isScore ? text.scoreSetup : text.songSetup}<Plus aria-hidden="true" size={16} /></summary>
            <p>{isScore ? text.scoreFirst : text.songFirst}</p>
            {isScore ? <ScorePrint text={text} /> : <LyricPrint text={text} />}
            {!isScore && <a className={styles.action} href={songGuide}>
              {text.songAction}<ArrowUpRight aria-hidden="true" size={15} />
            </a>}
          </details>
          {isScore ? (
            <a className={styles.action} href="#workflow" data-motion-link>
              {text.scoreAction}<ArrowRight aria-hidden="true" size={15} />
            </a>
          ) : (
            <Link className={styles.action} href={sitePath(locale, workPage(yue2Song.slug))} data-motion-link>
              {text.songListen}<ArrowRight aria-hidden="true" size={15} />
            </Link>
          )}
        </article>;
      })}
    </div>
  </section>;
}
