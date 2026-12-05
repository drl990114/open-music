'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowDown, AudioLines, Check, FileMusic, Guitar, Layers3, Music2, Sparkles } from 'lucide-react';
import { Button } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';
import { workflowExcerptSource, workflowScore, workflowWaveExcerpt, type WorkflowRevision } from '../lib/workflow-score';
import { exampleTitles, scoreModel } from '../lib/works';
import { ComparisonAudition } from './comparison-audition';
import styles from './workflow-showcase.module.css';

const steps = [
  { id: 'compose', icon: Sparkles },
  { id: 'edit', icon: FileMusic },
  { id: 'compare', icon: Layers3 },
] as const;

const copy = {
  'zh-CN': {
    project: exampleTitles.workflow['zh-CN'],
    lead: '主音吉他',
    part: '吉他分谱',
    bass: '贝斯',
    tracks: '四小节分轨总览',
    bars: '小节',
    scoreDescription: '主音吉他谱，四小节，4/4 拍。',
    comparison: { original: '第 2–3 小节共 8 个音符，每小节第 2、4 拍都弹。', candidate: '第 2–3 小节共 4 处休止，每小节第 2、4 拍留白。' },
    compare: '比较曲谱版本',
    separateTakes: '两段录音都从第 2 小节开始。听第 2、4 拍，候选的吉他停下时，贝斯还在往前走。',
    original: '原版',
    candidate: '候选',
    viewScore: '查看四小节吉他谱',
    openAudio: '打开选段录音',
    selected: '第 2–3 小节已选中',
    current: '当前曲谱',
    assistant: '创作助手',
    attachment: '吉他 · 第 2–3 小节',
    overview: '创作流程概览',
    scrollCue: '向下看选段修改',
    workflow: '曲谱创作流程',
    steps: {
      compose: {
        title: '灵感成谱',
        tab: '灵感成谱',
        description: '描述想听的音乐，试听模型起草的多轨曲谱，满意后采用。',
        prompt: '写一段深夜器乐。吉他留白，让贝斯带起节奏。',
        result: '吉他和贝斯已写入候选曲谱，可以试听，满意后再采用。',
      },
      edit: {
        title: '选段修改',
        tab: '选段修改',
        description: '这里选中了吉他的第 2–3 小节。模型只会改写选段。',
        prompt: '减少这两小节的吉他音符，给旋律多留些空间。',
        result: '候选谱在第 2–3 小节各留出两处休止。',
      },
      compare: {
        title: '比较与采用',
        tab: '比较与采用',
        description: '循环第 2–3 小节。切换原版与候选，听吉他何时让位给贝斯。',
        prompt: '第 2–3 小节少了几个音，看看旋律的留白。',
        result: '采用候选后，原版仍可在版本历史中找回。',
      },
    },
  },
  en: {
    project: exampleTitles.workflow.en,
    lead: 'Lead guitar',
    part: 'Guitar part',
    bass: 'Bass',
    tracks: 'Four-bar track overview',
    bars: 'Bars',
    scoreDescription: 'Four bars of lead guitar in 4/4.',
    comparison: { original: '8 notes in bars 2–3. The guitar plays beats 2 and 4 in both bars.', candidate: '4 rests in bars 2–3. The guitar drops out on beats 2 and 4 in both bars.' },
    compare: 'Compare score versions',
    separateTakes: 'Both clips start at bar 2. Listen to beats 2 and 4. The bass carries on when the candidate guitar drops out.',
    original: 'Original',
    candidate: 'Candidate',
    viewScore: 'View the four-bar guitar score',
    openAudio: 'Open audio excerpt',
    selected: 'Bars 2–3 selected',
    current: 'Current score',
    assistant: 'Music assistant',
    attachment: 'Guitar · Bars 2–3',
    overview: 'Composition workflow overview',
    scrollCue: 'Scroll to revise a passage',
    workflow: 'Composition workflow',
    steps: {
      compose: {
        title: 'An idea becomes a score',
        tab: 'Compose',
        description: 'Describe the music, listen to the multitrack draft, then apply it when it sounds right.',
        prompt: 'Write a late-night instrumental. Keep the guitar sparse and let the bass carry the groove.',
        result: 'The candidate score has guitar and bass parts. Listen before applying it.',
      },
      edit: {
        title: 'Revise selected bars',
        tab: 'Revise',
        description: 'Here, bars 2–3 of the guitar part are selected. The model revises just those bars.',
        prompt: 'Remove a few guitar notes from these two bars so the melody has more room.',
        result: 'The candidate leaves two rests in each of bars 2–3.',
      },
      compare: {
        title: 'Compare and apply',
        tab: 'Compare',
        description: 'Loop bars 2–3. Switch takes and listen for the guitar dropping out.',
        prompt: 'A few fewer notes in bars 2–3 leave more space in the melody.',
        result: 'After applying the candidate, you can still find the original in version history.',
      },
    },
  },
} as const;

type StepId = (typeof steps)[number]['id'];
type WorkflowCopy = (typeof copy)[SiteLocale];
type Revision = WorkflowRevision;
const storyMedia = '(min-width: 1000px) and (min-height: 720px) and (prefers-reduced-motion: no-preference)';

const { bars } = workflowScore;
const comparisonFragment = '#workflow-compare';
const compareStep = steps.findIndex(step => step.id === 'compare');

function ScoreIllustration({ selected, revision, active, compare = false }: { selected: boolean; revision: Revision; active: boolean; compare?: boolean }) {
  return <div className={styles.notation} data-revision={revision} aria-hidden="true">
    {bars.map(({ chord, before, after }, index) => {
      const highlighted = selected && (index === 1 || index === 2);
      const notes = revision === 'candidate' ? after : before;
      return <svg key={chord} viewBox="0 0 150 98" className={styles.measure} data-selected={highlighted || undefined}>
        {active && <>
          <text x="8" y="15" className={styles.barNumber}>{index + 1}</text>
          <text x="24" y="18" className={styles.chord}>{chord}</text>
          {[40, 48, 56, 64, 72].map(y => <line className={styles.staff} key={y} x1="0" y1={y} x2="150" y2={y} />)}
          <line className={styles.barline} x1={index === 3 ? 144 : 149} x2={index === 3 ? 144 : 149} y1="40" y2="72" />
          {index === 3 && <line className={styles.endline} x1="149" x2="149" y1="40" y2="72" />}
          {index === 0 && <>
            <text x="1" y="73" className={styles.clef}>𝄞</text>
            <text x="24" y="55" className={styles.signature}>4<tspan x="24" y="69">4</tspan></text>
          </>}
          {index === 1 && compare && <text x="0" y="73" className={styles.compareClef}>𝄞</text>}
          {index === 2 && <text x="1" y="73" className={styles.repeatClef}>𝄞</text>}
          <g className={styles.notes} key={revision}>
            {notes.map((pitch, beat) => {
              const x = index === 0 ? 53 + beat * 26 : 31 + beat * 32;
              const changed = compare && before[beat] !== after[beat];
              return <g key={beat} transform={`translate(${x} 0)`} data-changed-beat={changed ? beat + 1 : undefined}>
                {changed && <g className={styles.beatMark}>
                  <rect x="-9" y="23" width="19" height="55" rx="3" />
                  <text x="0" y="92" textAnchor="middle">{beat + 1}</text>
                </g>}
                {pitch === null ? <path data-rest="" className={styles.rest} d="M-2 42 3 48-2 54 3 60Q-6 55-2 67Q-11 56-3 55L-7 51 0 46Z" />
                  : <g transform={`translate(0 ${72 - pitch * 4})`}>
                    <ellipse rx="5.2" ry="3.6" transform="rotate(-23)" /><path d="M4.6 -1 V-25" className={styles.stem} />
                  </g>}
              </g>;
            })}
          </g>
        </>}
      </svg>;
    })}
  </div>;
}

function TrackOverview({ text, selected, revision }: { text: WorkflowCopy; selected: boolean; revision: Revision }) {
  return <div className={styles.tracks} role="group" aria-label={text.tracks}>
    <div className={styles.ruler} aria-hidden="true">
      <span>{text.bars}</span>
      {bars.map((bar, index) => <span key={bar.chord}>{index + 1}</span>)}
    </div>
    {(['lead', 'bass'] as const).map(part => {
      const Icon = part === 'lead' ? Guitar : AudioLines;
      return <div key={part} className={styles.track} data-part={part}>
        <span className={styles.trackName}><Icon size={13} aria-hidden="true" />{text[part]}</span>
        {bars.map((bar, index) => <div key={bar.chord} className={styles.clip} aria-hidden="true"
          data-selected={selected && part === 'lead' && (index === 1 || index === 2) || undefined}>
          {(part === 'bass' ? bar.bass : revision === 'candidate' ? bar.after : bar.before).map((pitch, beat) =>
            <i key={beat} style={{ '--pitch': pitch ?? 0 } as CSSProperties} data-rest={pitch === null || undefined} />)}
        </div>)}
      </div>;
    })}
  </div>;
}

function StudioPanel({ step, text, active, animate, revision, onRevision, locale }: {
  locale: SiteLocale;
  step: StepId;
  text: WorkflowCopy;
  active: boolean;
  animate: boolean;
  revision: Revision;
  onRevision: (revision: Revision) => void;
}) {
  const editing = step === 'edit';
  const comparing = step === 'compare';
  const scoreRevision = comparing ? revision : 'original';
  const { prompt, result } = text.steps[step];
  return (
    <div className={styles.frame}>
      <div className={styles.windowBar}>
        <span className={styles.project}><Music2 size={16} aria-hidden="true" /><strong>{text.project}</strong></span>
        <span className={styles.demoLabel}>{scoreModel}</span>
      </div>
      <div className={styles.canvas} data-animate={animate || undefined}>
        <div className={styles.score} data-comparing={comparing || undefined}>
          {comparing && <div className={styles.compareControls}>
            <div className={styles.revisions} role="group" aria-label={text.compare}>
              <Button size="sm" variant="ghost" aria-pressed={revision === 'original'} onClick={() => onRevision('original')}>{text.original}</Button>
              <Button size="sm" variant="ghost" aria-pressed={revision === 'candidate'} onClick={() => onRevision('candidate')}>{text.candidate}</Button>
            </div>
            {active && <ComparisonAudition locale={locale} revision={revision} />}
          </div>}
          <TrackOverview text={text} selected={editing || comparing} revision={scoreRevision} />
          {!comparing && <div className={styles.toolbar}>
            <span><FileMusic size={16} aria-hidden="true" />{text.part}</span>
            <div className={styles.scoreStatus}><span />{editing ? text.selected : text.current}</div>
          </div>}
          <div className={styles.paper}>
            <span className="sr-only">{text.scoreDescription} {editing || comparing ? text.selected : ''}</span>
            <div className={styles.paperHeader}>
              <strong>{comparing ? text.attachment : text.project}</strong>
              <span>♩ = {workflowScore.tempo}</span>
            </div>
            <ScoreIllustration selected={editing || comparing} revision={scoreRevision} active={active} compare={comparing} />
            {comparing && <p className={styles.comparisonNote} role="status">{text.comparison[scoreRevision]}</p>}
          </div>
        </div>
        <div className={styles.assistant}>
          <div className={styles.assistantTitle}><Sparkles size={15} aria-hidden="true" />{text.assistant}</div>
          <p className={styles.prompt}>{prompt}</p>
          {editing && <span className={styles.attachment}><FileMusic size={13} aria-hidden="true" />{text.attachment}</span>}
          <p className={styles.result}><Check size={15} aria-hidden="true" />{result}</p>
        </div>
      </div>
    </div>
  );
}

export function WorkflowShowcase({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  const text = copy[locale];
  const id = useId();
  const [{ active, animate }, setActive] = useState({ active: 0, animate: false });
  const [revision, setRevision] = useState<Revision>('candidate');
  const showcase = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const recordManualStep = useRef<((step: number) => void) | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tabId = (index: number) => `${id}-tab-${steps[index]!.id}`;
  const panelId = (index: number) => `${id}-panel-${steps[index]!.id}`;

  useEffect(() => {
    const container = showcase.current;
    const chapters = rail.current;
    const panel = stage.current;
    if (!container || !chapters || !panel || typeof window.matchMedia !== 'function') return;

    const media = window.matchMedia(storyMedia);
    const markers = Array.from(chapters.children);
    let frame: number | undefined;
    let readingStep: number | undefined;
    let manualStep: number | undefined;
    let pendingStep: number | undefined;
    let lastScrollTime = -Infinity;
    let holdThroughScroll = false;
    // Independent scroll gestures can be distinguished even without scrollend.
    const gestureGap = 160;

    const measure = () => {
      const bounds = chapters.getBoundingClientRect();
      if (bounds.top >= window.innerHeight || bounds.bottom <= 0) return;
      const readingLine = Math.min(320, window.innerHeight * .3);
      return markers.reduce((active, marker, index) => marker.getBoundingClientRect().top <= readingLine ? index : active, 0);
    };

    const update = () => {
      frame = undefined;
      const next = measure();
      if (next === undefined) return;
      const previous = readingStep;
      readingStep = next;
      if (holdThroughScroll) return;
      if (previous !== next) {
        // If the visitor jumped ahead, scrolling forward must never send them
        // backwards. Resume when the scroll position catches up or reverses.
        if (manualStep !== undefined && previous !== undefined &&
          ((next > previous && next < manualStep) || (next < previous && next > manualStep))) {
          pendingStep = undefined;
          return;
        }
        pendingStep = next;
      }
      if (pendingStep === undefined) return;
      const hasPanelFocus = panel.querySelector('[role=tabpanel]:not([inert])')?.contains(document.activeElement);
      if (hasPanelFocus || panel.querySelector('[role=tab]:focus-visible')) return;
      const step = pendingStep;
      manualStep = undefined;
      pendingStep = undefined;
      setActive(current => current.active === step ? current : { active: step, animate: true });
    };

    function schedule() {
      if (media.matches && frame === undefined) frame = window.requestAnimationFrame(update);
    }

    const onScroll = () => {
      if (!media.matches) return;
      const now = performance.now();
      if (now - lastScrollTime > gestureGap) holdThroughScroll = false;
      lastScrollTime = now;
      schedule();
    };
    const onScrollEnd = () => {
      if (holdThroughScroll) readingStep = measure();
      holdThroughScroll = false;
      lastScrollTime = -Infinity;
    };
    recordManualStep.current = step => {
      if (!media.matches) return;
      readingStep = measure();
      manualStep = step;
      pendingStep = undefined;
      // A click during an ongoing scroll takes effect immediately and survives
      // the rest of that gesture, including its already scheduled frame.
      holdThroughScroll = performance.now() - lastScrollTime < gestureGap;
    };

    const syncMode = () => {
      container.toggleAttribute('data-scroll-story', media.matches);
      readingStep = undefined;
      manualStep = undefined;
      pendingStep = undefined;
      lastScrollTime = -Infinity;
      holdThroughScroll = false;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
      schedule();
    };

    syncMode();
    media.addEventListener('change', syncMode);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scrollend', onScrollEnd);
    window.addEventListener('resize', schedule);
    panel.addEventListener('focusout', schedule);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      media.removeEventListener('change', syncMode);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scrollend', onScrollEnd);
      window.removeEventListener('resize', schedule);
      panel.removeEventListener('focusout', schedule);
      recordManualStep.current = null;
      container.removeAttribute('data-scroll-story');
    };
  }, []);

  useEffect(() => {
    const openFragment = () => {
      const comparing = window.location.hash === comparisonFragment;
      if (!comparing && window.location.hash !== '#workflow') return;
      const step = comparing ? compareStep : 0;
      // The desktop score stays pinned for three chapters. Land at its final
      // marker so normal scrolling resumes at the chapter the visitor chose.
      if (comparing && showcase.current?.hasAttribute('data-scroll-story')) {
        rail.current?.children[step]?.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      recordManualStep.current?.(step);
      setActive(current => current.active === step ? current : { active: step, animate: false });
      if (comparing) document.getElementById(`${id}-tab-compare`)?.focus({ preventScroll: true });
    };
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(openFragment);
    };
    const repeat = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : null;
      // A second click on the same fragment does not dispatch hashchange.
      if ((href === comparisonFragment || href === '#workflow') && href === window.location.hash) schedule();
    };
    if (window.location.hash === comparisonFragment || window.location.hash === '#workflow') schedule();
    window.addEventListener('hashchange', openFragment);
    document.addEventListener('click', repeat);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', openFragment);
      document.removeEventListener('click', repeat);
    };
  }, [id]);

  function selectStep(step: number, animate: boolean) {
    recordManualStep.current?.(step);
    setActive(current => current.active === step ? current : { active: step, animate });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = steps.length;
    const next = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectStep(next, false);
    document.getElementById(tabId(next))?.focus();
  }

  const { id: currentId, icon: CurrentIcon } = steps[active]!;
  const currentStep = text.steps[currentId];

  return <>
    <noscript>
      <div className={styles.staticSteps}>
        {(['compose', 'edit'] as const).map(step => <details key={step} name={id}>
          <summary>{text.steps[step].title}</summary><p>{text.steps[step].description}</p>
        </details>)}
      </div>
    </noscript>
    <div className={styles.showcase} id={comparisonFragment.slice(1)} ref={showcase}>
      <div ref={rail} className={styles.markers} aria-hidden="true" data-story-markers="">
        {steps.map(step => <div key={step.id} />)}
      </div>
      <div className={styles.exhibit}>
        <aside className={styles.narrative} aria-label={text.overview}>
          <div key={currentId} className={styles.chapterCopy} data-animate={animate || undefined}>
            <span className={styles.chapterIcon}><CurrentIcon size={20} aria-hidden="true" /></span>
            <h3>{currentStep.title}</h3>
            <p>{currentStep.description}</p>
            {active === 0 && <span className={styles.scrollCue}><ArrowDown size={14} aria-hidden="true" />{text.scrollCue}</span>}
          </div>
        </aside>
        <div className={styles.stage} ref={stage}>
          <div className={styles.tabs} role="tablist" aria-label={text.workflow} style={{ '--active-step': active } as CSSProperties}>
            {steps.map(({ id, icon: Icon }, index) => (
              <Button
                key={id}
                id={tabId(index)}
                variant="ghost"
                className={styles.tab}
                role="tab"
                aria-selected={active === index}
                aria-controls={panelId(index)}
                tabIndex={active === index ? 0 : -1}
                onClick={event => selectStep(index, event.detail > 0)}
                onKeyDown={event => navigate(event, index)}
              >
                <Icon size={17} aria-hidden="true" />
                {text.steps[id].tab}
              </Button>
            ))}
          </div>
          <div className={styles.panels}>
            {steps.map((step, index) => (
              <div
                key={step.id}
                id={panelId(index)}
                role="tabpanel"
                aria-labelledby={tabId(index)}
                tabIndex={active === index ? 0 : -1}
                inert={active !== index}
                className={styles.panel}
              >
                <p className={styles.description}>{text.steps[step.id].description}</p>
                <StudioPanel locale={locale} step={step.id} text={text} active={active === index} animate={active === index && animate} revision={revision} onRevision={setRevision} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <noscript>
        <section className={styles.staticComparison} aria-labelledby={`${id}-comparison`}>
          <h3 id={`${id}-comparison`}>{text.steps.compare.title}</h3>
          <p>{text.separateTakes}</p>
          <div className={styles.staticTakes}>
            {(['original', 'candidate'] as const).map(version => {
              const excerpt = workflowExcerptSource(version);
              return <div key={version}>
                <h4>{text[version]}</h4>
                <p>{text.comparison[version]}</p>
                <audio controls preload="none" aria-label={text[version]}>
                  <source src={excerpt} type="audio/flac" />
                  <source src={workflowWaveExcerpt(version)} type="audio/wav" />
                </audio>
                <a href={excerpt} aria-label={`${text.openAudio} · ${text[version]}`}>{text.openAudio}</a>
                <details><summary>{text.viewScore}</summary>
                  <ScoreIllustration selected revision={version} active compare />
                </details>
              </div>;
            })}
          </div>
        </section>
      </noscript>
    </div>
  </>;
}
