import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { PracticeRecording } from './practice-recording';
import styles from './practice-examples.module.css';
import { CopyText } from './copy-text';
import { sitePath, type SiteLocale } from '../lib/locale';

const instruments = {
  guitar: 72,
  bass: 80,
  piano: 72,
};

const copy = {
  'zh-CN': {
    title: '从八小节练起。',
    intro: '选一件乐器，听一遍练习。下载曲谱后，在 OpenMusic 首页点「导入曲谱」，就能放慢练。',
    credits: '试听音源与署名', variation: '用 AI 写一首变体',
    how: '在桌面端打开「创作助手 → 技能 → 多轨写谱」，选好乐器后粘贴提示词，生成一份新的练习。',
    promptLabel: '写谱提示词',
    labels: { copy: '复制提示词', copied: '已复制', failed: '请使用系统复制命令复制上方提示词。' },
    exercises: {
      guitar: {
        title: '电吉他交替拨弦',
        piece: '弦间行',
        guide: '在第 3 弦依次弹 2、4、5、4 品，保持下、上拨交替。到第 3 小节，右手的动作继续，旋律换到第 2 弦。',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的入门电吉他独奏练习。用稳定的八分音符练上下交替拨弦，先同弦，后切换到相邻弦，限制在 1–5 品。',
      },
      bass: {
        title: '贝斯根音与五度',
        piece: '回到根音',
        guide: '用 A 弦空弦落在第一拍，第二拍后半拍留空，再接 E 音。最后一小节的 G、G♯ 连回开头的 A。',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、80 BPM 的入门贝斯独奏练习。用根音和五度做两小节律动，加入休止，最后两小节写出能接回开头的走向。',
      },
      piano: {
        title: '钢琴双手协调',
        piece: '掠光',
        guide: '左手以四分音符弹 C、G、E、G。右手先把高音 C 保持两拍，再用 E、D 回答。可以在桌面端分别试听左右手。',
        difficulty: '中级',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的中级钢琴独奏练习。左手用规律的分解和弦，右手用简短旋律，保持双手节奏能清楚分辨。',
      },
    },
  },
  en: {
    title: 'Eight bars for practice.',
    intro: 'Hear a study and download its score. Choose Import score on the OpenMusic home screen to practice it at your own pace.',
    credits: 'Recording credits', variation: 'Write a variation with AI',
    how: 'In the desktop app, open Music assistant → Skills → Compose a multitrack score. Select your instrument and paste the prompt to generate a new study.',
    promptLabel: 'Score prompt',
    labels: { copy: 'Copy prompt', copied: 'Copied', failed: 'Use your system’s Copy command to copy the prompt above.' },
    exercises: {
      guitar: {
        title: 'Guitar alternate picking',
        piece: 'String Crossing',
        guide: 'Play frets 2, 4, 5, 4 on the G string with alternating downstrokes and upstrokes. Keep the picking motion steady as you cross to the B string in bar 3.',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner electric guitar study in 4/4 at 72 BPM. Practice alternate picking with steady eighth notes. Start on one string, then cross to adjacent strings. Stay within frets 1–5.',
      },
      bass: {
        title: 'Bass roots and fifths',
        piece: 'The Return',
        guide: 'Land on open A on beat one. Leave the second half of beat two empty before playing E. The final G and G♯ lead back to the opening A.',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner bass study in 4/4 at 80 BPM. Build a two-bar groove from roots and fifths with some rests. Give the last two bars a phrase that leads back into the opening.',
      },
      piano: {
        title: 'Piano hand coordination',
        piece: 'Passing Light',
        guide: 'Play C, G, E, G in quarter notes with the left hand. Hold the high C for two beats before answering with E and D. Each hand has its own part in the download.',
        difficulty: 'Intermediate',
        prompt: 'Write an 8-bar intermediate solo piano study in 4/4 at 72 BPM. Give the left hand a steady broken-chord pattern and the right hand a short melody with a clearly distinct rhythm.',
      },
    },
  },
};

type Instrument = keyof typeof instruments;

function InstrumentStudy({ instrument }: { instrument: Instrument }) {
  if (instrument === 'piano') {
    return <span className={styles.study} data-instrument="piano" aria-hidden="true">
      <span className={styles.keyboard}>
        {['C', 'D', 'E', 'F', 'G', 'A', 'B'].map(note => <i key={note} data-note={note} />)}
      </span>
    </span>;
  }

  const strings = instrument === 'guitar' ? 6 : 4;
  const positions = instrument === 'guitar' ? [[1, 1], [2, 1], [2, 2], [3, 2]] : [[0, 1], [2, 3], [0, 3]];
  return <span className={styles.study} data-instrument={instrument} aria-hidden="true">
    <span className={styles.fingerboard} style={{ '--strings': strings } as CSSProperties}>
      {positions.map(([fret, string]) => <i key={`${fret}-${string}`} style={{ '--fret': fret, '--string': string } as CSSProperties} />)}
    </span>
  </span>;
}

export function PracticeExamples({ locale }: { locale: SiteLocale }) {
  const { title, intro, exercises, labels, promptLabel, credits, variation, how } = copy[locale];

  return <section id="practice" className="site-container site-section practice-section" aria-labelledby="practice-title">
    <div className="section-lead" data-reveal="0">
      <h2 id="practice-title">{title}</h2>
      <p>{intro}</p>
    </div>
    <div className={styles.catalog}>
      {(['guitar', 'bass', 'piano'] as const).map((instrument, index) => {
        const tempo = instruments[instrument];
        const promptId = `practice-prompt-${instrument}`;
        const exercise = exercises[instrument];
        return <details className={styles.exercise} key={instrument} id={`practice-${instrument}`} data-reading-section="" name="openmusic-practice-study" open={index === 0}>
          <summary>
            <h3 className={styles.summary}>
              <InstrumentStudy instrument={instrument} />
              <span className={styles.name}>{exercise.title}</span>
              <span className={styles.parameters}><span>{exercise.difficulty}</span><span>{tempo} BPM</span></span>
              <ChevronDown className={styles.chevron} size={20} aria-hidden="true" />
            </h3>
          </summary>
          <div className={styles.sheet}>
            <div className={styles.listeningNotes}>
              <h4>{exercise.piece}</h4>
              {locale === 'zh-CN' && <p className={styles.libraryTitle}>作品库曲名 <span lang="en">{copy.en.exercises[instrument].piece}</span></p>}
              <p>{exercise.guide}</p>
            </div>
            <PracticeRecording instrument={instrument} title={exercise.title} locale={locale} />
            <details className={styles.variation} id={`practice-${instrument}-variation`} data-reading-section="">
              <summary><ChevronRight size={15} aria-hidden="true" />{variation}</summary>
              <div className={styles.promptGroup}>
                <p className={styles.how}>{how}</p>
                <span className={styles.promptLabel}>{promptLabel}</span>
                <p id={promptId} className={styles.prompt}>{exercise.prompt}</p>
                <CopyText targetId={promptId} context={exercise.title} text={exercise.prompt} className="practice-copy" labels={labels} />
              </div>
            </details>
          </div>
        </details>;
      })}
    </div>
    <Link id="practice-recording-credits" className={styles.credits} href={sitePath(locale, 'credits') + '#practice-credits'}>{credits}</Link>
  </section>;
}
