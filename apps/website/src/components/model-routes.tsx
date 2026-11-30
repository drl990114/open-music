import { ArrowRight, ArrowUpRight } from 'lucide-react';
import type { SiteLocale } from '../lib/locale';
import styles from './model-routes.module.css';

const copy = {
  'zh-CN': {
    eyebrow: '模型接入',
    title: '用自己的模型',
    titleEnd: '做音乐。',
    intro: '用语言模型写谱和改谱，或用音乐模型把歌词变成带人声的歌曲。',
    settings: '设置',
    score: {
      engine: '本地大语言模型',
      title: '写出可编辑的多轨曲谱',
      description: '描述想要的旋律、和弦或配器，生成一份可试听的候选曲谱。采用后，可以选中小节，在对话中提出修改。',
      example: '曲谱示意',
      exampleTitle: '夜行草稿',
      exampleDetails: '吉他、贝斯、鼓组',
      setting: '模型与密钥',
      setup: '连接 Ollama、LM Studio 或自己的云端模型 API。用草稿测试连接和曲谱输出，确认后再保存。',
      action: '查看选段改谱流程',
    },
    song: {
      engine: 'YuE2-Turbo 歌曲生成',
      title: '用歌词生成带人声的歌曲',
      description: '在项目中打开「生成歌曲」，输入歌词和风格。生成后可以试听、设为项目主音频，或另存为 FLAC。',
      example: '歌词与风格示例',
      chorus: '副歌',
      lyric: '等街灯一盏一盏亮起',
      exampleDetails: '中文独立流行 · 女声',
      setting: '歌曲生成',
      setup: '填写自备的 YuE2-Turbo 服务地址和 API Key。远程地址需使用 HTTPS，本机回环地址支持 HTTP。',
      action: '查看 YuE2-Turbo 部署说明',
    },
  },
  en: {
    eyebrow: 'Connect your model',
    title: 'Make music',
    titleEnd: 'with your own model.',
    intro: 'Use a language model to write and revise scores, or a music model to turn lyrics into a song with vocals.',
    settings: 'Settings',
    score: {
      engine: 'Local language models',
      title: 'Write editable multitrack scores',
      description: 'Describe the melody, chords, or arrangement you want. Listen to the candidate score, then apply it to start editing selected bars in the conversation.',
      example: 'Score example',
      exampleTitle: 'Night Drive',
      exampleDetails: 'Guitar, bass, drums',
      setting: 'Models & keys',
      setup: 'Connect Ollama, LM Studio, or a hosted API. Test the connection and check score output with your draft before saving.',
      action: 'See how to edit selected bars',
    },
    song: {
      engine: 'YuE2-Turbo song generation',
      title: 'Turn lyrics into songs with vocals',
      description: 'Open Generate song in a project and enter lyrics and a style. Listen to the result, set it as the project’s main audio, or save it as FLAC.',
      example: 'Lyrics and style example',
      chorus: 'Chorus',
      lyric: 'When the streetlights come on',
      exampleDetails: 'Chinese indie pop · Female vocals',
      setting: 'Song generation',
      setup: 'Enter the URL and API key for your own YuE2-Turbo service. Remote URLs require HTTPS. Loopback addresses can use HTTP.',
      action: 'Read the YuE2-Turbo deployment guide',
    },
  },
} as const;

const measures = [
  { chord: 'Em', notes: [2, 4, 3, 5] },
  { chord: 'Cmaj7', notes: [4, 2, 1, 3] },
  { chord: 'G', notes: [2, 4, 5, 3] },
  { chord: 'D', notes: [1, 2, 4, 3] },
] as const;

const waveform = [12, 26, 19, 34, 48, 32, 22, 45, 56, 40, 26, 18, 42, 62, 51, 70, 48, 36, 54, 76, 62, 84, 68, 47, 57, 91, 75, 56, 38, 59, 72, 46, 28, 54, 65, 43, 34, 22, 36, 22, 13];

export function ModelRoutes({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const { eyebrow, title, titleEnd, intro, settings, score, song } = copy[locale];
  return (
    <section id="models" className="site-container site-section" aria-labelledby="models-title">
      <div className="section-lead" data-reveal="0">
        <div>
          <p className="site-kicker">{eyebrow}</p>
          <h2 id="models-title" className={styles.title}><span>{title}</span>{locale === 'en' ? ' ' : null}<span>{titleEnd}</span></h2>
        </div>
        <p>{intro}</p>
      </div>

      <div className={styles.routes}>
        <article className={styles.route} data-reveal="0">
          <p className={styles.engine}>{score.engine}</p>
          <h3>{score.title}</h3>
          <p className={styles.description}>{score.description}</p>

          <div className={`${styles.example} ${styles.manuscript}`} aria-hidden="true">
            <div className={styles.printHeader}><span>{score.example}</span><span>♪ = 96</span></div>
            <p className={styles.sheetTitle}>{score.exampleTitle}</p>
            <div className={styles.staff}>
              {measures.map(({ chord, notes }) => (
                <div className={styles.measure} key={chord}>
                  <span>{chord}</span>
                  {notes.map((pitch, index) => <i key={index} style={{ marginBottom: pitch * 4 }} />)}
                </div>
              ))}
            </div>
            <p className={styles.printFoot}>{score.exampleDetails}</p>
          </div>

          <div className={styles.details}>
            <p className={styles.settings}>{settings} <span aria-hidden="true">→</span> {score.setting}</p>
            <p>{score.setup}</p>
          </div>
          <a className="site-text-link" href="#workflow" data-motion-link>
            {score.action} <ArrowRight size={16} aria-hidden="true" />
          </a>
        </article>

        <article className={`${styles.route} ${styles.songRoute}`} data-reveal="55">
          <p className={styles.engine}>{song.engine}</p>
          <h3>{song.title}</h3>
          <p className={styles.description}>{song.description}</p>

          <div className={`${styles.example} ${styles.songPrint}`} aria-hidden="true">
            <div className={styles.printHeader}><span>{song.example}</span><span>{song.chorus}</span></div>
            <p className={styles.sheetTitle}>{song.lyric}</p>
            <div className={styles.waveform}>
              {waveform.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
            </div>
            <p className={styles.printFoot}>{song.exampleDetails}</p>
          </div>

          <div className={styles.details}>
            <p className={styles.settings}>{settings} <span aria-hidden="true">→</span> {song.setting}</p>
            <p>{song.setup}</p>
          </div>
          <a className="site-text-link" href="https://github.com/NoizAI/YuE2-Turbo#deploy-the-accelerated-service" target="_blank" rel="noreferrer" data-motion-link>
            {song.action} <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </article>
      </div>
    </section>
  );
}
