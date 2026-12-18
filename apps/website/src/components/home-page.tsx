import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownRight, ArrowDownToLine, ArrowUp, ArrowUpRight, AudioLines, ChevronDown, CirclePlay } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { HomeNavigation } from './home-navigation';
import { DownloadSection } from './download-section';
import type { InstallerRelease } from '../lib/installers';
import { CollectionShelf } from './collection-shelf';
import { HomeMotion } from './home-motion';
import { ModelRoutes } from './model-routes';
import { PracticeExamples } from './practice-examples';
import { SamplePlayer } from './sample-player';
import { ScenarioHeading } from './scenario-heading';
import { WorkPartAudition } from './work-part-audition';
import { WorkflowShowcase } from './workflow-showcase';
import { WorkspaceFiles } from './workspace-files';
import { DesktopWalkthrough } from './desktop-walkthrough';
import { demo } from '../lib/demo';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { faqs, siteLinks } from '../lib/site';
import { waterTowerScore } from '../lib/works';
import '../app/home.css';
import '../app/home-motion.css';

function Brand({ label }: { label: string }) {
  return (
    <a className="brand" href="#top" aria-label={label}>
      <Image src="/openmusic.svg" alt="" width={36} height={36} />
      <span>OpenMusic</span>
    </a>
  );
}

function LocalWorkspace({ locale }: { locale: SiteLocale }) {
  const copy = homeCopy[locale];
  const { notes, slug } = waterTowerScore;
  const { title, genre } = notes[locale];
  return (
    <section id="workspace" className="site-container site-section" aria-labelledby="workspace-title">
      <div className="split-section">
        <div className="section-lead" data-reveal="0">
          <ScenarioHeading section="workspace" locale={locale} title={copy.workspaceTitle} />
          <p>{copy.workspacePractice}</p>
          <p>{copy.workspaceIntro}</p>
        </div>
        <div className="workspace-example" data-reveal="50">
          <div className="workspace-record">
            <Image src={`/works/${slug}.webp`} alt="" width={76} height={76} />
            <div><h3>{title}</h3><p>{genre} · Guitar Pro</p></div>
            <a className="site-text-link" href={`/works/${slug}.gp`} download={title + '.gp'} data-motion-link>
              <ArrowDownToLine size={16} aria-hidden="true" />{copy.workspaceDownload}<span className="sr-only"> · {title}</span>
            </a>
          </div>
          <WorkPartAudition locale={locale} slug={slug} />
        </div>
      </div>
      <DesktopWalkthrough locale={locale} />
    </section>
  );
}

export function HomePage({ locale, release }: { locale: SiteLocale; release?: Promise<InstallerRelease | null> }) {
  const copy = homeCopy[locale];
  return (
    <HomeMotion>
      <a className="skip-link" href="#main">{copy.skip}</a>
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Brand label={copy.home} />
          <HomeNavigation locale={locale} />
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <SamplePlayer key={demo.audioUrl} locale={locale}>
          <div className="hero-copy">
            <p className="hero-kicker"><AudioLines size={21} strokeWidth={2.2} aria-hidden="true" />{copy.kicker}</p>
            <h1 id="hero-title" data-hero-enter="1">
              <span>{copy.title[0]}</span>{locale === 'en' ? ' ' : null}
              <span>{copy.title[1]}</span>
            </h1>
            <p className="hero-intro" data-hero-enter="2">{copy.introduction}</p>
            <div className="hero-actions" data-hero-enter="2">
              <Button asChild variant="default" className="hero-download">
                <a href="#download"><ArrowDownToLine size={18} aria-hidden="true" /><span>{copy.download}<span className="hero-app-name"> OpenMusic</span></span></a>
              </Button>
              <Button asChild variant="ghost" className="hero-watch">
                <a href="#desktop-walkthrough"><CirclePlay size={18} aria-hidden="true" />{copy.watch}</a>
              </Button>
            </div>
          </div>
        </SamplePlayer>

        <CollectionShelf locale={locale} />

        <PracticeExamples locale={locale} />

        <section id="workflow" className="site-container site-section workflow-section" aria-labelledby="workflow-title">
          <div className="section-lead" data-reveal="0">
            <ScenarioHeading section="workflow" locale={locale} title={copy.workflowTitle} />
            <p>
              {copy.workflowDescription}
              <a className="site-text-link" href="#model-route-song" data-motion-link>
                {copy.lyricsLink}<ArrowDownRight size={16} aria-hidden="true" />
              </a>
            </p>
          </div>
          <div data-reveal="50"><WorkflowShowcase locale={locale} /></div>
        </section>

        <ModelRoutes locale={locale} />

        <LocalWorkspace locale={locale} />

        <DownloadSection locale={locale} release={release} links={siteLinks} />

        <section id="faq" className="site-container site-section faq-section" aria-labelledby="faq-title">
          <div className="faq-intro" data-reveal="0">
            <h2 id="faq-title">{copy.faq}</h2>
            {siteLinks.feedback ? <a className="site-text-link" href={siteLinks.feedback} target="_blank" rel="noreferrer" data-motion-link>{copy.feedback} <ArrowUpRight size={16} aria-hidden="true" /></a> : null}
          </div>
          <div className="faq-list" data-reveal="55">
            <WorkspaceFiles locale={locale} />
            {faqs[locale].map(({ question, answer }) => (
              <details key={question}>
                <summary>{question}<ChevronDown size={18} aria-hidden="true" /></summary>
                <div className="faq-answer"><p>{answer}</p></div>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="site-container site-footer">
        <Brand label={copy.home} />
        <nav aria-label={copy.footer}>
          <Link href={sitePath(locale, 'works')}>{copy.collection}</Link>
          <a href="#faq">{copy.faq}</a>
          {siteLinks.guide ? <a href={siteLinks.guide} target="_blank" rel="noreferrer">{copy.guide}</a> : null}
          <Link href={sitePath(locale, 'credits')}>{copy.credits}</Link>
          <a href="#top">{copy.top} <ArrowUp size={14} aria-hidden="true" /></a>
        </nav>
        <small>© 2026 OpenMusic</small>
      </footer>
    </HomeMotion>
  );
}
