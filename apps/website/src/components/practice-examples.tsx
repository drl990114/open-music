import { AudioLines, Guitar, Piano } from 'lucide-react';
import { CopyPracticePrompt } from './copy-practice-prompt';
import type { SiteLocale } from '../lib/locale';

const instruments = {
  guitar: { icon: Guitar, tempo: 72, seconds: 27 },
  bass: { icon: AudioLines, tempo: 80, seconds: 24 },
  piano: { icon: Piano, tempo: 72, seconds: 27 },
};

const copy = {
  'zh-CN': {
    title: '为正在学的乐器写一首练习曲。',
    intro: '在桌面端选择「技能 → 多轨写谱」，只勾选要练的乐器，再粘贴提示词。拿到曲谱后，选中难点小节循环跟练。',
    bars: '8 小节',
    seconds: (value: number) => `约 ${value} 秒`,
    labels: { copy: '复制提示词', copied: '已复制', failed: '无法自动复制，请手动选中上方提示词。' },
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
    title: 'Write a practice piece for your instrument.',
    intro: 'On desktop, choose Skills → Compose a multitrack score, select just the instrument you play, and paste a prompt. Loop the tricky bars to practice along.',
    bars: '8 bars',
    seconds: (value: number) => `about ${value}s`,
    labels: { copy: 'Copy prompt', copied: 'Copied', failed: 'Automatic copying is unavailable. Select the prompt above to copy it.' },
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

export function PracticeExamples({ locale }: { locale: SiteLocale }) {
  const { title, intro, bars, seconds, exercises, labels } = copy[locale];

  return <section id="practice" className="site-container site-section practice-section" aria-labelledby="practice-title">
    <div className="section-lead" data-reveal="0">
      <h2 id="practice-title">{title}</h2>
      <p>{intro}</p>
    </div>
    <div className="features-grid">
      {(['guitar', 'bass', 'piano'] as const).map((instrument, index) => {
        const { icon: Icon, tempo, seconds: duration } = instruments[instrument];
        const exercise = exercises[instrument];
        return <article className="feature-card practice-card" key={instrument} data-reveal={index * 50}>
          <span className="feature-icon"><Icon size={22} aria-hidden="true" /></span>
          <h3>{exercise.title}</h3>
          <p className="practice-measures">{[exercise.difficulty, bars, `${tempo} BPM`, seconds(duration)].join(' · ')}</p>
          <blockquote>{exercise.prompt}</blockquote>
          <CopyPracticePrompt title={exercise.title} prompt={exercise.prompt} labels={labels} />
        </article>;
      })}
    </div>
  </section>;
}
