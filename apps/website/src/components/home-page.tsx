import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownRight, ArrowDownToLine, ArrowUp, ArrowUpRight, AudioLines, ChevronDown, FileMusic, FolderOpen, GitBranch } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { HeroListenLink } from './hero-listen-link';
import { HeroSleeve } from './hero-sleeve';
import { HomeMotion } from './home-motion';
import { ModelRoutes } from './model-routes';
import { PracticeExamples } from './practice-examples';
import { SamplePlayer } from './sample-player';
import { WorkflowShowcase } from './workflow-showcase';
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

export function HomePage({ locale }: { locale: SiteLocale }) {
  const copy = homeCopy[locale];
  return (
    <HomeMotion>
      <a className="skip-link" href="#main">{copy.skip}</a>
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Brand label={copy.home} />
          <nav className="main-nav" aria-label={copy.nav}>
            <a href="#listen">{copy.listen}</a>
            <a href="#workflow">{copy.workflow}</a>
            <a href="#models">{copy.models}</a>
            <a href="#practice">{copy.practice}</a>
            <a href="#faq">{copy.faq}</a>
          </nav>
          <div className="header-tools">
            <LanguageSwitch locale={locale} page="home" />
            <div className="site-header-actions">
              <Button asChild variant="ghost" className="site-cta site-cta-nav">
                <a href={githubRepositoryUrl} target="_blank" rel="noreferrer" aria-label={`GitHub · ${copy.source}`}>GitHub <ArrowUpRight size={15} aria-hidden="true" /></a>
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="site-hero" aria-labelledby="hero-title">
          <div className="site-container hero-inner">
            <div className="hero-copy">
              <p className="site-kicker hero-kicker" data-hero-enter="0"><AudioLines size={19} strokeWidth={1.8} aria-hidden="true" />{copy.kicker}</p>
              <h1 id="hero-title" data-hero-enter="1"><span>{copy.title[0]}</span>{locale === 'en' ? ' ' : null}<span>{copy.title[1]}</span></h1>
              <nav className="hero-models" aria-label={copy.models} data-hero-enter="2">
                <a href="#models" data-model-route="model-route-score" className="connection-link" data-motion-link>
                  <span><strong translate="no">LLM</strong> <span>{copy.scoreModel}</span></span>
                  <ArrowDownRight size={15} aria-hidden="true" />
                </a>
                <a href="#models" data-model-route="model-route-song" className="connection-link" data-motion-link>
                  <span><strong translate="no">YuE2-Turbo</strong> <span>{copy.songModel}</span></span>
                  <ArrowDownRight size={15} aria-hidden="true" />
                </a>
              </nav>
              <div className="hero-actions" data-hero-enter="3">
                <HeroListenLink locale={locale} />
                <a className="hero-workflow-link" href="#workflow" data-motion-link>{copy.explore} <ArrowDownRight size={14} aria-hidden="true" /></a>
              </div>
            </div>
            <HeroSleeve locale={locale} />
          </div>
        </section>

        <section id="listen" className="site-container site-section listen-section" aria-labelledby="listen-title">
          <div className="section-lead" data-reveal="0">
            <h2 id="listen-title">{copy.demo}</h2>
            <a className="site-text-link listen-score" href={demo.scoreUrl} download data-motion-link>
              {copy.score} <ArrowDownToLine size={16} aria-hidden="true" />
            </a>
          </div>
          <div data-reveal="55"><SamplePlayer locale={locale} /></div>
        </section>

        <section id="workflow" className="site-container site-section workflow-section" aria-labelledby="workflow-title">
          <div className="section-lead" data-reveal="0">
            <div>
              <p className="site-kicker">{copy.workflow}</p>
              <h2 id="workflow-title">{copy.workflowTitle[0]}<wbr />{copy.workflowTitle[1]}</h2>
            </div>
            <p>{copy.workflowDescription}</p>
          </div>
          <div data-reveal="50"><WorkflowShowcase locale={locale} /></div>
        </section>

        <ModelRoutes locale={locale} />

        <PracticeExamples locale={locale} />

        <section id="features" className="site-container site-section features-section" aria-labelledby="features-title">
          <div className="section-lead" data-reveal="0">
            <h2 id="features-title">{copy.workbench}</h2>
          </div>
          <div className="features-grid">
            <article className="feature-card" data-reveal="0">
              <h3><FolderOpen size={21} aria-hidden="true" />{copy.localProjects}</h3>
              <p>{copy.localDescription}</p>
            </article>
            <article className="feature-card" data-reveal="55">
              <h3><GitBranch size={21} aria-hidden="true" />{copy.versions}</h3>
              <p>{copy.versionsDescription}</p>
            </article>
            <article className="feature-card" data-reveal="100">
              <h3><FileMusic size={21} aria-hidden="true" />{copy.exports}</h3>
              <dl className="format-list">
                <div><dt>{copy.importLabel}</dt><dd>Guitar Pro, JSON</dd></div>
                <div><dt>{copy.exportLabel}</dt><dd>Guitar Pro, JSON, MIDI, WAV</dd></div>
              </dl>
            </article>
          </div>
        </section>

        <section id="download" className="site-container site-section download-section" aria-labelledby="download-title">
          <div className="download-stage" data-reveal="0">
            <div className="download-copy">
              <h2 id="download-title">{copy.downloadTitle}</h2>
              <p>macOS <span>·</span> Windows <span>·</span> Linux</p>
            </div>
            <div className="download-links">
              <Button asChild variant="default" className="site-cta site-cta-download">
                {siteLinks.download ? (
                  <a href={siteLinks.download} target="_blank" rel="noreferrer">{copy.download} <ArrowDownToLine size={18} aria-hidden="true" /></a>
                ) : (
                  <a href={`${githubRepositoryUrl}/blob/main/${locale === 'en' ? 'README.md#get-started' : 'README_CN.md#快速上手'}`} target="_blank" rel="noreferrer">{copy.runFromSource} <ArrowUpRight size={16} aria-hidden="true" /></a>
                )}
              </Button>
              {siteLinks.download ? null : <p className="download-status">{copy.downloadUnavailable}</p>}
              {siteLinks.source ? <a className="site-text-link" href={siteLinks.source} target="_blank" rel="noreferrer" data-motion-link>{copy.viewSource} <ArrowUpRight size={16} aria-hidden="true" /></a> : null}
            </div>
          </div>
        </section>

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
          {siteLinks.guide ? <a href={siteLinks.guide} target="_blank" rel="noreferrer">{copy.guide}</a> : null}
          <Link href={sitePath(locale, 'credits')}>{copy.credits}</Link>
          <a href="#top">{copy.top} <ArrowUp size={14} aria-hidden="true" /></a>
        </nav>
        <small>© 2026 OpenMusic</small>
      </footer>
    </HomeMotion>
  );
}
