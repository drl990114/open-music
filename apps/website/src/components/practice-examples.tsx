import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { PracticeRecording } from './practice-recording';
import { ScenarioHeading } from './scenario-heading';
import styles from './practice-examples.module.css';
import { CopyText } from './copy-text';
import { sitePath, type SiteLocale } from '../lib/locale';
import { exampleTitles, modelCreditLabel, scoreModel } from '../lib/works';

const instruments = {
  guitar: 72,
  bass: 80,
  piano: 72,
};

const copy = {
  'zh-CN': {
    title: '从八小节练起',
    intro: '吉他换弦总慢半拍？弹钢琴时双手合不上？把乐器、水平和难点告诉 AI，让它为你量身写一段练习曲。',
    tryIt: '先听一段，再把提示词里的速度和难度换成适合自己的。',
    credits: '音源与署名', variation: '查看并复制 AI 练习曲提示词',
    how: '在桌面版「创作助手 → 技能 → 多轨写谱」选好乐器，粘贴提示词，按需调整后生成。',
    promptLabel: '写谱提示词',
    labels: { copy: '复制提示词', copied: '已复制', failed: '请使用系统复制命令复制上方提示词。' },
    exercises: {
      guitar: {
        title: '电吉他交替拨弦',
        guide: '在第 3 弦的 2、4、5、4 品交替上下拨弦，重音落在第 2、4 拍。第 5、7 小节改为强调第 1、4、7 个音。',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的入门电吉他独奏练习。用稳定的八分音符练上下交替拨弦，先同弦，后切换到相邻弦，限制在 1–5 品。',
      },
      bass: {
        title: '贝斯根音与五度',
        guide: '从 A 弦空弦起，第 2 拍后半拍留空。循环时听末尾的 G、G♯ 如何回到 A。',
        difficulty: '入门',
        prompt: '写一首 4/4 拍、8 小节、80 BPM 的入门贝斯独奏练习。用根音和五度做两小节律动，加入休止，最后两小节写出能接回开头的走向。',
      },
      piano: {
        title: '钢琴双手协调',
        guide: '左手轻弹 C、G、E、G，右手保持两拍长音。留意第 4 小节的收音和第 5 小节的起句。',
        difficulty: '中级',
        prompt: '写一首 4/4 拍、8 小节、72 BPM 的中级钢琴独奏练习。左手用规律的分解和弦，右手用简短旋律，保持双手节奏能清楚分辨。',
      },
    },
  },
  en: {
    title: 'Eight-bar studies',
    intro: 'Losing time when you switch strings? Tell AI your instrument, level and the technique you want to work on. Get a study built around that one skill.',
    tryIt: 'Listen to an example, then adapt the tempo and difficulty in its prompt.',
    credits: 'Recording credits', variation: 'View and copy the AI exercise prompt',
    how: 'In the desktop app, open Music assistant → Skills → Compose a multitrack score. Choose an instrument and personalize the prompt before generating.',
    promptLabel: 'Score prompt',
    labels: { copy: 'Copy prompt', copied: 'Copied', failed: 'Use your system’s Copy command to copy the prompt above.' },
    exercises: {
      guitar: {
        title: 'Guitar alternate picking',
        guide: 'Use alternate picking on frets 2, 4, 5, 4 of the G string. Accent beats 2 and 4, then notes 1, 4 and 7 in bars 5 and 7.',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner electric guitar study in 4/4 at 72 BPM. Practice alternate picking with steady eighth notes. Start on one string, then cross to adjacent strings. Stay within frets 1–5.',
      },
      bass: {
        title: 'Bass roots and fifths',
        guide: 'Start on open A and rest on the “and” of beat 2. Loop the final G and G♯ back to A.',
        difficulty: 'Beginner',
        prompt: 'Write an 8-bar beginner bass study in 4/4 at 80 BPM. Build a two-bar groove from roots and fifths with some rests. Give the last two bars a phrase that leads back into the opening.',
      },
      piano: {
        title: 'Piano hand coordination',
        guide: 'Play C, G, E, G softly under the two-beat melody. Listen for the release in bar 4 and the new phrase in bar 5.',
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
  const { title, intro, tryIt, exercises, labels, promptLabel, credits, variation, how } = copy[locale];

  return <section id="practice" className="site-container site-section split-section practice-section" aria-labelledby="practice-title">
    <div className="section-lead" data-reveal="0">
      <ScenarioHeading section="practice" locale={locale} title={title} />
      <p>{intro}</p>
      <p>{tryIt}</p>
      <Link id="practice-recording-credits" className={styles.credits} href={sitePath(locale, 'credits') + '#practice-credits'}>{credits}</Link>
    </div>
    <div className={styles.catalog}>
      {(['guitar', 'bass', 'piano'] as const).map((instrument, index) => {
        const tempo = instruments[instrument];
        const promptId = `practice-prompt-${instrument}`;
        const exercise = exercises[instrument];
        const titles = exampleTitles.practice[instrument];
        return <details className={styles.exercise} data-reveal={index * 45} key={instrument} id={`practice-${instrument}`} data-reading-section="" name="openmusic-practice-study" open={index === 0}>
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
              <h4>{titles[locale]}</h4>
              <p className={styles.libraryTitle}>
                {locale === 'zh-CN' && <>作品库曲名 <span lang="en">{titles.en}</span> · </>}
                {modelCreditLabel[locale]} <bdi>{scoreModel}</bdi>
              </p>
              <p>{exercise.guide}</p>
            </div>
            <PracticeRecording instrument={instrument} title={titles[locale]} locale={locale} />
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
  </section>;
}
