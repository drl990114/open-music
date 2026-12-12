import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, Menu } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { FloatingDetails } from './floating-details';
import { HeroRecording } from './hero-recording';
import { DownloadSection } from './download-section';
import type { InstallerRelease } from '../lib/installers';
import { CollectionShelf } from './collection-shelf';
import { HomeMotion } from './home-motion';
import { ModelRoutes } from './model-routes';
import { PracticeExamples } from './practice-examples';
import { SampleConsole, SamplePlayer } from './sample-player';
import { WorkflowShowcase } from './workflow-showcase';
import { WorkspaceFiles } from './workspace-files';
import { DesktopWalkthrough } from './desktop-walkthrough';
import { demo } from '../lib/demo';
import { LanguageSwitch } from './language-switch';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { faqs, githubRepositoryUrl, siteLinks } from '../lib/site';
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

export function HomePage({ locale, release }: { locale: SiteLocale; release?: Promise<InstallerRelease | null> }) {
  const copy = homeCopy[locale];
  const navigation = <>
    <a href="#listen">{copy.listen}</a>
    <a href="#workflow-compare">{copy.compare}</a>
    <a href="#practice">{copy.practice}</a>
    <a href="#models">{copy.models}</a>
  </>;
  const source = <a href={githubRepositoryUrl} target="_blank" rel="noreferrer" aria-label={`GitHub · ${copy.source}`}>GitHub <ArrowUpRight size={14} aria-hidden="true" /></a>;
  return (
    <HomeMotion>
      <a className="skip-link" href="#main">{copy.skip}</a>
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Brand label={copy.home} />
          <nav className="main-nav" aria-label={copy.nav}>
            <div className="header-links">{navigation}</div>
            <div className="header-tools">
              <LanguageSwitch locale={locale} page="home" />
              <div className="site-header-actions">{source}</div>
              <Button asChild className="site-cta-nav">
                <a href="#download"><ArrowDownToLine size={16} aria-hidden="true" />{copy.getApp}</a>
              </Button>
              <FloatingDetails className="mobile-nav">
                <summary aria-label={copy.nav}><Menu size={19} aria-hidden="true" /></summary>
                <div>{navigation}{source}<LanguageSwitch locale={locale} page="home" /></div>
              </FloatingDetails>
            </div>
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <SamplePlayer key={demo.audioUrl} locale={locale}>
          <section className="site-hero" aria-labelledby="hero-title">
            <div className="hero-inner">
              <picture className="hero-backdrop">
                <source media="(max-width: 539px), (max-width: 680px) and (min-height: 461px)" srcSet="/art/daybreak-valley.webp" />
                <Image src="/art/daybreak-panorama.webp" alt="" width={1920} height={670} unoptimized loading="eager" fetchPriority="high" />
              </picture>
              <div className="hero-copy">
                <h1 id="hero-title" data-hero-enter="1"><span>{copy.title[0]}</span>{locale === 'en' ? ' ' : null}<span>{copy.title[1]}</span></h1>
                <p className="hero-intro" data-hero-enter="2">{copy.introduction}</p>
              </div>
              <HeroRecording />
            </div>
          </section>

          <section id="listen" className="site-container site-section listen-section" aria-labelledby="listen-title">
            <div className="section-lead" data-reveal="0">
              <h2 id="listen-title">{copy.demo}</h2>
              <a className="site-text-link listen-score" href={demo.scoreUrl} download={`${demo.titles[locale]}.gp`} data-motion-link>
                {copy.score} <ArrowDownToLine size={16} aria-hidden="true" />
              </a>
            </div>
            <div data-reveal="55"><SampleConsole /></div>
            <div className="listen-foot">
              <a href="#workflow-compare" className="listen-next" data-motion-link>{copy.nextComparison} <ArrowRight size={16} aria-hidden="true" /></a>
              <Link href={`${sitePath(locale, 'credits')}#sample-resources`}>{copy.sampleCredits} <ArrowUpRight size={14} aria-hidden="true" /></Link>
            </div>
            <CollectionShelf locale={locale} />
          </section>
        </SamplePlayer>

        <section id="workflow" className="site-container site-section workflow-section" aria-labelledby="workflow-title">
          <div className="section-lead" data-reveal="0">
            <h2 id="workflow-title">{copy.workflowTitle}</h2>
            <p>{copy.workflowDescription}</p>
          </div>
          <div data-reveal="50"><WorkflowShowcase locale={locale} /></div>
          <DesktopWalkthrough locale={locale} />
        </section>

        <PracticeExamples locale={locale} />

        <ModelRoutes locale={locale} />

        <WorkspaceFiles locale={locale} />

        <DownloadSection locale={locale} release={release} links={siteLinks} />

        <section id="faq" className="site-container site-section faq-section" aria-labelledby="faq-title">
          <div className="faq-intro" data-reveal="0">
            <h2 id="faq-title">{copy.faq}</h2>
            {siteLinks.feedback ? <a className="site-text-link" href={siteLinks.feedback} target="_blank" rel="noreferrer" data-motion-link>{copy.feedback} <ArrowUpRight size={16} aria-hidden="true" /></a> : null}
          </div>
          <div className="faq-list" data-reveal="55">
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
