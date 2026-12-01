import { AudioWaveform, ExternalLink, ListMusic, PanelsTopLeft } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { SiteLocale } from '../lib/locale';
import styles from './model-routes.module.css';

const copy = {
  'zh-CN': {
    eyebrow: '模型接入',
    title: '用 LLM 写谱，',
    titleEnd: '用 YuE2-Turbo 写歌。',
    intro: '本地写谱可用 Ollama 或 LM Studio，也可接入兼容的云端 API。生成人声歌曲需自备 YuE2-Turbo 服务。',
    settings: '设置',
    choose: '选择创作模型',
    scoreMode: 'LLM 写谱',
    songMode: 'YuE2-Turbo 成歌',
    score: {
      title: '写出可编辑的多轨曲谱',
      description: '描述旋律、和弦或配器。试听并采用候选谱，再选中小节告诉 LLM 怎么改。',
      example: '曲谱示意',
      exampleTitle: '夜行草稿',
      exampleDetails: '吉他、贝斯、鼓组',
      setting: '模型与密钥',
      setup: '选择本地模型，或连接云端 API。保存前可测试连接，让模型试改一个小节。',
      action: '查看选段改谱流程',
    },
    song: {
      title: '让歌词变成带人声的歌曲',
      description: '填入歌词，描述曲风或唱法。生成后可试听、设为项目主音频，或另存为 FLAC。',
      example: '歌词与风格示例',
      chorus: '副歌',
      lyric: '等街灯一盏一盏亮起',
      exampleDetails: '中文独立流行 · 女声',
      setting: '歌曲生成',
      setup: '填入自备服务的地址和 API Key。远程连接需 HTTPS，本机回环地址可用 HTTP。',
      action: '查看 YuE2-Turbo 部署说明',
    },
  },
  en: {
    eyebrow: 'Connect your model',
    title: 'An LLM for scores.',
    titleEnd: 'YuE2-Turbo for songs.',
    intro: 'Use Ollama, LM Studio, or a compatible cloud API for scores. Songs need your own YuE2-Turbo service.',
    settings: 'Settings',
    choose: 'Choose a composition model',
    scoreMode: 'LLM scores',
    songMode: 'YuE2-Turbo songs',
    score: {
      title: 'Write editable multitrack scores',
      description: 'Describe a melody, chords, or instrumentation. Preview the draft, apply it, then select the bars you want the LLM to revise.',
      example: 'Score example',
      exampleTitle: 'Night Drive',
      exampleDetails: 'Guitar, bass, drums',
      setting: 'Models & keys',
      setup: 'Choose a local model or connect a cloud API. Before saving, test the connection and try a one-bar revision.',
      action: 'See how to edit selected bars',
    },
    song: {
      title: 'Turn lyrics into songs with vocals',
      description: 'Enter lyrics and describe the genre or vocal style. Listen to the song, use it as the project’s main recording, or save it as FLAC.',
      example: 'Lyrics and style example',
      chorus: 'Chorus',
      lyric: 'When the streetlights come on',
      exampleDetails: 'Chinese indie pop · Female vocals',
      setting: 'Song generation',
      setup: 'Enter your service URL and API key. Use HTTPS for remote servers or HTTP on loopback.',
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
  const { eyebrow, title, titleEnd, intro, settings, choose, scoreMode, songMode, score, song } = copy[locale];
  return (
    <section id="models" className="site-container site-section" aria-labelledby="models-title">
      <div className="section-lead" data-reveal="0">
        <div>
          <p className="site-kicker">{eyebrow}</p>
          <h2 id="models-title" className={styles.title}><span>{title}</span>{locale === 'en' ? ' ' : null}<span>{titleEnd}</span></h2>
        </div>
        <p>{intro}</p>
      </div>

      <fieldset className={styles.routes} data-reveal="45">
        <legend className="sr-only">{choose}</legend>
        <input className={styles.choice} type="radio" id="model-route-score" name="model-route" data-mode="score" defaultChecked />
        <label className={styles.tab} htmlFor="model-route-score"><ListMusic size={18} aria-hidden="true" /> {scoreMode}</label>
        <input className={styles.choice} type="radio" id="model-route-song" name="model-route" data-mode="song" />
        <label className={styles.tab} htmlFor="model-route-song"><AudioWaveform size={18} aria-hidden="true" /> {songMode}</label>

        <article className={styles.route} data-panel="score" aria-labelledby="model-score-title">
          <div className={styles.manuscript} aria-hidden="true">
            <div className={styles.scorePaper}>
              <div className={styles.printHeader}><span>{score.example}</span><span>♩ = 96</span></div>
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
          </div>
          <div className={styles.notes}>
            <h3 id="model-score-title">{score.title}</h3>
            <p className={styles.description}>{score.description}</p>
            <div className={styles.details}>
              <p className={styles.settings}><PanelsTopLeft size={15} aria-hidden="true" />{settings}<span aria-hidden="true">/</span>{score.setting}</p>
              <p>{score.setup}</p>
            </div>
            <a className={styles.action} href="#workflow" data-motion-link>{score.action}</a>
          </div>
        </article>

        <article className={styles.route} data-panel="song" aria-labelledby="model-song-title">
          <div className={styles.songPrint} aria-hidden="true">
            <div className={styles.printHeader}><span>{song.example}</span><span>{song.chorus}</span></div>
            <p className={styles.sheetTitle}>{song.lyric}</p>
            <div className={styles.waveform}>
              {waveform.map((height, index) => <i key={index} style={{ height: `${height}%`, '--bar-delay': `${index * 6}ms` } as CSSProperties} />)}
            </div>
            <p className={styles.printFoot}>{song.exampleDetails}</p>
          </div>
          <div className={styles.notes}>
            <h3 id="model-song-title">{song.title}</h3>
            <p className={styles.description}>{song.description}</p>
            <div className={styles.details}>
              <p className={styles.settings}><PanelsTopLeft size={15} aria-hidden="true" />{settings}<span aria-hidden="true">/</span>{song.setting}</p>
              <p>{song.setup}</p>
            </div>
            <a className={styles.action} href="https://github.com/NoizAI/YuE2-Turbo#deploy-the-accelerated-service" target="_blank" rel="noreferrer" data-motion-link>
              {song.action} <ExternalLink size={14} aria-hidden="true" />
            </a>
          </div>
        </article>
      </fieldset>
    </section>
  );
}
