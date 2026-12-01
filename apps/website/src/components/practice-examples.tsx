import type { CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import styles from './practice-examples.module.css';
import { CopyPracticePrompt } from './copy-practice-prompt';
import type { SiteLocale } from '../lib/locale';

const instruments = {
  guitar: 72,
  bass: 80,
  piano: 72,
};

const copy = {
  'zh-CN': {
    title: '从八小节练起。',
    intro: '选一项练习，复制提示词。在桌面端的「创作助手 → 技能 → 多轨写谱」中勾选对应乐器，再粘贴生成。',
    promptLabel: '写谱提示词',
    labels: { copy: '复制提示词', copied: '已复制', failed: '请使用系统复制命令复制上方提示词。' },
    exercises: {
      guitar: {
        title: '电吉他交替拨弦',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的入门电吉他独奏练习。用稳定的八分音符练上下交替拨弦，先同弦，后切换到相邻弦，限制在 1–5 品。',
      },
      bass: {
        title: '贝斯根音与五度',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、80 BPM 的入门贝斯独奏练习。用根音和五度做两小节律动，加入休止，最后两小节写出能接回开头的走向。',
      },
      piano: {
        title: '钢琴双手协调',
        difficulty: '中级',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的中级钢琴独奏练习。左手用规律的分解和弦，右手用简短旋律，保持双手节奏能清楚分辨。',
      },
    },
  },
  en: {
    title: 'Eight bars for practice.',
    intro: 'Choose a study and copy its prompt. In the desktop app, open Music assistant → Skills → Compose a multitrack score, select the instrument, and paste.',
    promptLabel: 'Score prompt',
    labels: { copy: 'Copy prompt', copied: 'Copied', failed: 'Use your system’s Copy command to copy the prompt above.' },
    exercises: {
      guitar: {
        title: 'Guitar alternate picking',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner electric guitar study in 4/4 at 72 BPM. Practice alternate picking with steady eighth notes. Start on one string, then cross to adjacent strings. Stay within frets 1–5.',
      },
      bass: {
        title: 'Bass roots and fifths',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner bass study in 4/4 at 80 BPM. Build a two-bar groove from roots and fifths with some rests. Give the last two bars a phrase that leads back into the opening.',
      },
      piano: {
        title: 'Piano hand coordination',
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
  const { title, intro, exercises, labels, promptLabel } = copy[locale];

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
        return <details className={styles.exercise} key={instrument} name="openmusic-practice-study" open={index === 0}>
          <summary>
            <h3 className={styles.summary}>
              <InstrumentStudy instrument={instrument} />
              <span className={styles.name}>{exercise.title}</span>
              <span className={styles.parameters}><span>{exercise.difficulty}</span><span>{tempo} BPM</span></span>
              <ChevronDown className={styles.chevron} size={20} aria-hidden="true" />
            </h3>
          </summary>
          <div className={styles.sheet}>
            <div className={styles.promptGroup}>
              <span className={styles.promptLabel}>{promptLabel}</span>
              <p id={promptId} className={styles.prompt}>{exercise.prompt}</p>
            </div>
            <CopyPracticePrompt promptId={promptId} title={exercise.title} prompt={exercise.prompt} labels={labels} />
          </div>
        </details>;
      })}
    </div>
  </section>;
}
