import { ArrowRight, AudioWaveform, ExternalLink, ListMusic } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SiteLocale } from '../lib/locale';
import styles from './model-routes.module.css';

const copy = {
  'zh-CN': {
    eyebrow: '模型接入', title: '用 LLM 写谱，', titleEnd: '用 YuE2-Turbo 写歌。',
    intro: '写谱可用 Ollama、LM Studio 或云端 API。人声歌曲由你自己的 YuE2-Turbo 服务生成。',
    choose: '选择创作方式', input: '创作输入', output: '生成内容', settings: '设置',
    score: {
      mode: '编写曲谱', engine: '本地或云端 LLM', title: '编配乐器，逐小节修改。',
      input: '旋律、和弦、配器要求，或一段选中的曲谱。', output: '可编辑的多轨曲谱。先试听候选，再决定是否采用。',
      setting: '模型与密钥', setup: '先在 Ollama 或 LM Studio 加载本地模型，也可连接兼容的云端 API。保存前可试改一个小节。',
      example: '曲谱示意', sheet: '夜行草稿', credit: '吉他、贝斯、鼓组', action: '查看选段改谱流程',
    },
    song: {
      mode: '生成歌曲', engine: '自备 YuE2-Turbo', title: '给歌词配上人声和伴奏。',
      input: '分段歌词、曲风和唱法。', output: '带人声的歌曲。试听后可设为项目主音频，或另存为 FLAC。',
      setting: '歌曲生成', setup: '连接自备的 YuE2-Turbo 服务并填写 API Key。远程地址使用 HTTPS，本机回环地址可用 HTTP。',
      example: '歌词与风格示例', sheet: '等街灯一盏一盏亮起', credit: '中文独立流行 · 女声', chorus: '副歌', action: '查看 YuE2-Turbo 部署说明',
    },
  },
  en: {
    eyebrow: 'Model connections', title: 'An LLM for scores.', titleEnd: 'YuE2-Turbo for songs.',
    intro: 'Use Ollama, LM Studio, or a cloud API for scores. Connect your own YuE2-Turbo service for songs with vocals.',
    choose: 'Choose a creative workflow', input: 'Input', output: 'Output', settings: 'Settings',
    score: {
      mode: 'Write a score', engine: 'Local or cloud LLM', title: 'Arrange the parts. Revise by bar.',
      input: 'A melody, chords, an arrangement brief, or selected bars.', output: 'An editable multitrack score. Audition the draft before applying it.',
      setting: 'Models & keys', setup: 'Load a local model in Ollama or LM Studio, or connect a compatible cloud API. Try a one-bar revision before saving.',
      example: 'Score example', sheet: 'Night Drive', credit: 'Guitar, bass, drums', action: 'See how to edit selected bars',
    },
    song: {
      mode: 'Generate a song', engine: 'Self-hosted YuE2-Turbo', title: 'Set your lyrics to music.',
      input: 'Lyrics in sections, a genre, and a vocal style.', output: 'A song with vocals. Listen, set it as the project’s main recording, or save a FLAC.',
      setting: 'Song generation', setup: 'Connect your own YuE2-Turbo service with its URL and API key. Use HTTPS remotely or HTTP on loopback.',
      example: 'Lyrics and style example', sheet: 'When the streetlights come on', credit: 'Chinese indie pop · Female vocals', chorus: 'Chorus', action: 'Read the YuE2-Turbo deployment guide',
    },
  },
} as const;

const measures = [
  { chord: 'Em', pitches: [2, 4, 3, 5] }, { chord: 'Cmaj7', pitches: [4, 2, 1, 3] },
  { chord: 'G', pitches: [2, 4, 5, 3] }, { chord: 'D', pitches: [1, 2, 4, 3] },
];
const waveform = [12, 26, 19, 34, 48, 32, 22, 45, 56, 40, 26, 18, 42, 62, 51, 70, 48, 36, 54, 76, 62, 84, 68, 47, 57, 91, 75, 56, 38, 59, 72, 46, 28, 54, 65, 43, 34, 22, 36, 22, 13];
const modes = ['score', 'song'] as const;
const guides = { score: '#workflow', song: 'https://github.com/NoizAI/YuE2-Turbo/tree/7c88813bfff9db9127f11c35b9e1b72983ded200#deploy-the-accelerated-service' };

export function ModelRoutes({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const text = copy[locale];
  return (
    <section id="models" className="site-container site-section" aria-labelledby="models-title">
      <div className="section-lead" data-reveal="0">
        <div><p className="site-kicker">{text.eyebrow}</p>
          <h2 id="models-title" className={styles.title}><span>{text.title}</span>{locale === 'en' ? ' ' : null}<span>{text.titleEnd}</span></h2>
        </div>
        <p>{text.intro}</p>
      </div>
      <fieldset className={styles.routes} data-reveal="45">
        <legend className="sr-only">{text.choose}</legend>
        {modes.map(mode => {
          const Icon = mode === 'score' ? ListMusic : AudioWaveform;
          return <RouteChoice key={mode} mode={mode} name={text[mode].mode} engine={text[mode].engine} icon={<Icon size={21} aria-hidden="true" />} />;
        })}
        {modes.map(mode => {
          const route = text[mode];
          const isScore = mode === 'score';
          const Arrow = isScore ? ArrowRight : ExternalLink;
          return <article key={mode} id={`model-panel-${mode}`} className={styles.route} data-panel={mode} aria-labelledby={`model-${mode}-title`}>
            <div className={styles.notes}>
              <h3 id={`model-${mode}-title`}>{route.title}</h3>
              <dl className={styles.specs}>
                <div><dt>{text.input}</dt><dd>{route.input}</dd></div>
                <div><dt>{text.output}</dt><dd>{route.output}</dd></div>
              </dl>
              <p className={styles.settings}>{text.settings}<span aria-hidden="true"> / </span>{route.setting}</p>
              <p className={styles.setup}>{route.setup}</p>
              <a className={styles.action} href={guides[mode]} target={isScore ? undefined : '_blank'} rel={isScore ? undefined : 'noreferrer'} data-motion-link>
                {route.action} <Arrow size={15} aria-hidden="true" />
              </a>
            </div>
            <div className={isScore ? styles.manuscript : styles.songPrint} aria-hidden="true">
              <div className={styles.print}>
                <div className={styles.printHeader}><span>{route.example}</span><span>{isScore ? '♩ = 96' : text.song.chorus}</span></div>
                <p className={styles.sheetTitle}>{route.sheet}</p>
                {isScore ? <div className={styles.staff}>
                  {measures.map(({ chord, pitches }) => <div className={styles.measure} key={chord}>
                    <span>{chord}</span>{pitches.map((pitch, index) => <i key={index} style={{ marginBottom: pitch * 4 }} />)}
                  </div>)}
                </div> : <div className={styles.waveform}>
                  {waveform.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
                </div>}
                <p className={styles.printFoot}>{route.credit}</p>
              </div>
            </div>
          </article>;
        })}
      </fieldset>
    </section>
  );
}

function RouteChoice({ mode, name, engine, icon }: { mode: typeof modes[number]; name: string; engine: string; icon: ReactNode }) {
  const id = `model-route-${mode}`;
  return <>
    <input className={styles.choice} type="radio" id={id} name="model-route" data-mode={mode} aria-controls={`model-panel-${mode}`} defaultChecked={mode === 'score'} />
    <label className={styles.tab} htmlFor={id}>{icon}<span><strong>{name}</strong><small>{engine}</small></span></label>
  </>;
}
