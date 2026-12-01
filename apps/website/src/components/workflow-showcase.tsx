'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowDown, AudioLines, Check, FileMusic, Guitar, Layers3, Music2, Sparkles } from 'lucide-react';
import { Button } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';
import styles from './workflow-showcase.module.css';

const steps = [
  { id: 'compose', icon: Sparkles },
  { id: 'edit', icon: FileMusic },
  { id: 'compare', icon: Layers3 },
] as const;

const copy = {
  'zh-CN': {
    project: '夜行草稿',
    projectCandidate: '夜行草稿 · 候选',
    demo: '流程演示',
    lead: '主音吉他',
    bass: '贝斯',
    tracks: '编制',
    compare: '比较曲谱版本',
    original: '原版',
    candidate: '候选',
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
        description: '切换原版和候选，看看第 2–3 小节增加的休止。桌面端还可循环试听这一段。',
        prompt: '第 2–3 小节少了几个音，看看旋律的留白。',
        result: '采用候选后，原版仍可在版本历史中找回。',
      },
    },
  },
  en: {
    project: 'Night Drive',
    projectCandidate: 'Night Drive · Candidate',
    demo: 'Workflow demo',
    lead: 'Lead guitar',
    bass: 'Bass',
    tracks: 'Instrumentation',
    compare: 'Compare score versions',
    original: 'Original',
    candidate: 'Candidate',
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
        description: 'Switch versions to see the new rests in bars 2–3. In the desktop app, loop the same passage to hear the difference.',
        prompt: 'A few fewer notes in bars 2–3 leave more space in the melody.',
        result: 'After applying the candidate, you can still find the original in version history.',
      },
    },
  },
} as const;

type StepId = (typeof steps)[number]['id'];
type WorkflowCopy = (typeof copy)[SiteLocale];
type Revision = 'original' | 'candidate';
const storyMedia = '(min-width: 1000px) and (min-height: 720px) and (prefers-reduced-motion: no-preference)';

const bars = [
  { chord: 'Em', before: [2, 4, 3, 5], after: [2, 4, 3, 5] },
  { chord: 'Cmaj7', before: [4, 2, 1, 3], after: [4, null, 1, null] },
  { chord: 'G', before: [2, 4, 5, 3], after: [2, null, 5, null] },
  { chord: 'D', before: [1, 2, 4, 3], after: [1, 2, 4, 3] },
];

function ScoreIllustration({ selected, revision, active }: { selected: boolean; revision: Revision; active: boolean }) {
  if (!active) return <svg className={styles.notation} viewBox="0 0 568 128" aria-hidden="true" />;
  return (
    <svg className={styles.notation} data-revision={revision} viewBox="0 0 568 128" aria-hidden="true">
      {selected && <rect x="172" y="7" width="262" height="102" rx="4" className={styles.highlight} />}
      {[47, 56, 65, 74, 83].map(y => <line className={styles.staff} key={y} x1="10" y1={y} x2="558" y2={y} />)}
      {[10, 172, 303, 434, 558].map(x => <line className={styles.staff} key={x} x1={x} y1="47" x2={x} y2="83" />)}
      <text x="16" y="85" className={styles.clef}>𝄞</text>
      <text x="48" y="62" className={styles.signature}>4<tspan x="48" y="79">4</tspan></text>
      {bars.map(({ chord, before, after }, barIndex) => {
        const xOffset = 78 + barIndex * 131;
        return (
          <g key={chord} className={barIndex === 1 || barIndex === 2 ? styles.changedBar : undefined}>
            <text x={xOffset} y="29" className={styles.chord}>{chord}</text>
            <text x={xOffset} y="121" className={styles.barNumber}>{barIndex + 1}</text>
            <g key={revision} className={styles.notes}>{(revision === 'candidate' ? after : before).map((pitch, noteIndex) => {
              const x = xOffset + noteIndex * 22;
              if (pitch === null) return <path key={noteIndex} d="M-2 55 3 61-2 67Q6 71 0 76" transform={`translate(${x} 0)`} />;
              const y = 83 - pitch * 4.5;
              return <g key={noteIndex} transform={`translate(${x} ${y})`}><ellipse rx="5.1" ry="3.4" transform="rotate(-22)" /><path d="M 4.5 -1 V -26" /></g>;
            })}</g>
          </g>
        );
      })}
    </svg>
  );
}

function StudioPanel({ step, text, active, animate, revision, onRevision }: {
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
        <span className={styles.demoLabel}>{text.demo}</span>
      </div>
      <div className={styles.canvas} data-animate={animate || undefined}>
        <div className={styles.score}>
          <div className={styles.toolbar}>
            <span><Guitar size={16} aria-hidden="true" />{text.lead}</span>
            {comparing ? (
              <div className={styles.revisions} role="group" aria-label={text.compare}>
                <Button size="sm" variant="ghost" aria-pressed={revision === 'original'} onClick={() => onRevision('original')}>{text.original}</Button>
                <Button size="sm" variant="ghost" aria-pressed={revision === 'candidate'} onClick={() => onRevision('candidate')}>{text.candidate}</Button>
              </div>
            ) : (
              <div className={styles.scoreStatus}><span />{editing ? text.selected : text.current}</div>
            )}
          </div>
          <div className={styles.paper}>
            <div className={styles.paperHeader}>
              <strong data-long-title={comparing ? text.projectCandidate : undefined}><span>{scoreRevision === 'candidate' ? text.projectCandidate : text.project}</span></strong>
              <span>♩ = 96</span>
            </div>
            <ScoreIllustration selected={editing || comparing} revision={scoreRevision} active={active} />
          </div>
          <div className={styles.tracks} role="group" aria-label={text.tracks}>
            <span><Guitar size={14} aria-hidden="true" />{text.lead}</span>
            <span><AudioLines size={14} aria-hidden="true" />{text.bass}</span>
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

  return (
    <div className={styles.showcase} ref={showcase}>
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
                <StudioPanel step={step.id} text={text} active={active === index} animate={active === index && animate} revision={revision} onRevision={setRevision} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <noscript>
        <div className={styles.staticSteps}>
          {steps.map(({ id: step }, index) => (
            <details key={step} name={id} open={index === 0}>
              <summary>{text.steps[step].title}</summary>
              <p>{text.steps[step].description}</p>
              {step === 'compare' && (['original', 'candidate'] as const).map(version => (
                <details key={version} name={`${id}-versions`}>
                  <summary>{text[version]}</summary>
                  <ScoreIllustration selected revision={version} active />
                </details>
              ))}
            </details>
          ))}
        </div>
      </noscript>
    </div>
  );
}
