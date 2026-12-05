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
    eyebrow: '模型接入', title: '写成谱，也能唱成歌。',
    introduction: '试听已有曲谱无需模型。开始创作时，按你想得到的作品连接服务。',
    scoreTitle: '编写多轨曲谱', scoreService: 'Ollama、LM Studio 或兼容的云端 API',
    scoreExample: '原版吉他分谱', scoreName: exampleTitles.workflow['zh-CN'], scoreParts: '主音吉他与贝斯',
    scoreResult: '描述乐器和节奏，或选中几小节提出修改。试听候选版本，再把喜欢的乐句用到谱中。',
    scoreSetup: '连接写谱模型',
    scoreFirst: '先在 Ollama 或 LM Studio 加载模型，或准备云端服务的密钥。在「设置 → 模型与密钥」添加连接。新建作品后打开「创作助手」开始写谱。',
    scoreAction: '查看选段改谱流程',
    songTitle: '给歌词配上人声', songService: '自备 YuE2-Turbo 服务与 API Key',
    songExample: '副歌歌词节选', style: '普通话合成器流行 · 女声',
    copyLyrics: '复制歌词', copyStyle: '复制风格', copied: '已复制', copyFailed: '已选中文字，请使用系统复制命令。', styleLabel: '风格',
    songResult: '用分段歌词和曲风生成带人声、伴奏的录音，另存为 FLAC。歌曲版本附带 ABC 时，还可以把旋律与和弦转成可编辑的曲谱。',
    songSetup: '连接成歌服务',
    songFirst: '在「设置 → 歌曲生成」填入服务地址和密钥，测试连接。远程服务使用 HTTPS。在作品里打开「生成歌曲」，输入歌词和曲风。',
    songAction: '查看 YuE2-Turbo 部署说明',
    songListen: `试听《${yue2Song.notes['zh-CN'].title}》`,
  },
  en: {
    eyebrow: 'Model connections', title: 'Write a score. Set lyrics to music.',
    introduction: 'Play existing scores without a model. Connect a service when you want to write a score or generate a song.',
    scoreTitle: 'Arrange a multitrack score', scoreService: 'Ollama, LM Studio, or a compatible cloud API',
    scoreExample: 'Original guitar part', scoreName: exampleTitles.workflow.en, scoreParts: 'Lead guitar and bass',
    scoreResult: 'Describe the parts or select a few bars to revise. Audition the draft, then keep the phrases you want in your score.',
    scoreSetup: 'Connect a score model',
    scoreFirst: 'Load a model in Ollama or LM Studio, or get a key from your cloud provider. Add the connection in Settings → Models & keys. Open Music assistant in a new project to start writing.',
    scoreAction: 'Explore passage editing',
    songTitle: 'Turn lyrics into vocals', songService: 'Your own YuE2-Turbo service and API key',
    songExample: 'Chorus lyrics excerpt', style: 'Mandarin synth-pop · Female vocals',
    copyLyrics: 'Copy lyrics', copyStyle: 'Copy style', copied: 'Copied', copyFailed: 'Text selected. Use your system’s Copy command.', styleLabel: 'Style',
    songResult: 'Generate vocals and accompaniment from lyrics and a style. Save the recording as FLAC. Takes with ABC can also become an editable score with melody and chords.',
    songSetup: 'Connect a song service',
    songFirst: 'Add your service URL and key in Settings → Song generation, then test the connection. Use HTTPS for remote services. Open Generate song in your project to enter lyrics and a style.',
    songAction: 'YuE2-Turbo deployment guide',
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
  return <section id="models" className="site-container site-section" aria-labelledby="models-title">
    <div className="section-lead" data-reveal="0">
      <div><p className="site-kicker">{text.eyebrow}</p><h2 id="models-title">{text.title}</h2></div>
      <p>{text.introduction}</p>
    </div>
    <div className={styles.routes}>
      {(['score', 'song'] as const).map(mode => {
        const isScore = mode === 'score';
        const Arrow = isScore ? ArrowRight : ArrowUpRight;
        return <article className={styles.route} key={mode} id={`model-route-${mode}`} tabIndex={-1} aria-labelledby={`model-${mode}-title`}>
          <header className={styles.heading}>
            <h3 id={`model-${mode}-title`}>{isScore ? text.scoreTitle : text.songTitle}</h3>
            <p>{isScore ? text.scoreService : text.songService}</p>
          </header>
          {isScore ? <ScorePrint text={text} /> : <LyricPrint text={text} />}
          <p className={styles.result}>{isScore ? text.scoreResult : text.songResult}</p>
          <div className={styles.actions}>
            {!isScore && <Link className={styles.action} href={sitePath(locale, workPage(yue2Song.slug))}>
              {text.songListen}<ArrowRight aria-hidden="true" size={15} />
            </Link>}
            <details className={styles.setup}>
              <summary>{isScore ? text.scoreSetup : text.songSetup}<Plus aria-hidden="true" size={16} /></summary>
              <p>{isScore ? text.scoreFirst : text.songFirst}</p>
            </details>
            <a className={styles.action} href={isScore ? '#workflow' : songGuide} data-motion-link>
              {isScore ? text.scoreAction : text.songAction}<Arrow aria-hidden="true" size={15} />
            </a>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
