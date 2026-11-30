import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowDownToLine, ArrowUpRight, ChevronDown, Code2, FolderOpen, GitBranch } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { HeroListenLink } from './hero-listen-link';
import { HomeMotion } from './home-motion';
import { ModelRoutes } from './model-routes';
import { PracticeExamples } from './practice-examples';
import { SamplePlayer } from './sample-player';
import { WorkflowShowcase } from './workflow-showcase';
import { demo } from '../lib/demo';
import { LanguageSwitch } from './language-switch';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { faqs, siteLinks } from '../lib/site';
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
            <a href="#models">{copy.models}</a>
            <a href="#listen">{copy.listen}</a>
            <a href="#workflow">{copy.workflow}</a>
            <a href="#practice">{copy.practice}</a>
            <a href="#faq">{copy.faq}</a>
          </nav>
          <LanguageSwitch locale={locale} page="home" />
          <div className="site-header-actions">
            {siteLinks.source ? <a className="site-icon-link" href={siteLinks.source} target="_blank" rel="noreferrer" aria-label={copy.source}><Code2 size={19} aria-hidden="true" /></a> : null}
            <Button asChild variant="ghost" className="site-cta site-cta-nav">
              <a href="#download">{copy.desktop} <ArrowUpRight size={15} aria-hidden="true" /></a>
            </Button>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="site-hero" aria-labelledby="hero-title">
          <div className="site-container hero-inner">
            <div className="hero-copy">
              <p className="site-kicker hero-kicker" data-hero-enter="0">{copy.kicker}</p>
              <h1 id="hero-title" data-hero-enter="1"><span>{copy.title[0]}</span>{locale === 'en' ? ' ' : null}<span>{copy.title[1]}</span></h1>
              <p className="hero-description" data-hero-enter="2">
                {locale === 'en' ? <>
                  <span>Write and revise multitrack scores with a <strong>local language model</strong>.</span>
                  <span>Connect your own <strong translate="no">YuE2-Turbo</strong> service to turn lyrics into songs with vocals.</span>
                </> : <>
                  <span>用<strong>本地大语言模型</strong>写多轨曲谱，再选段修改。</span>
                  <span>接入自备的 <strong translate="no">YuE2-Turbo</strong> 服务，把歌词做成带人声的歌。</span>
                </>}
              </p>
              <div className="hero-actions" data-hero-enter="3">
                <Button asChild variant="default" className="site-cta site-cta-primary">
                  <a href="#download">{siteLinks.download ? copy.get : copy.desktop} <ArrowUpRight size={17} aria-hidden="true" /></a>
                </Button>
                <HeroListenLink locale={locale} />
              </div>
            </div>
            <div className="hero-art" aria-hidden="true">
              <div className="hero-record">
                <div className="hero-record-image">
                  <Image src="/art/vinyl-label.webp" alt="" fill sizes="(max-width: 680px) 90vw, (max-width: 1160px) 62vw, 735px" fetchPriority="high" loading="eager" />
                </div>
              </div>
            </div>
            <a href="#models" className="hero-next" data-motion-link>
              <span className="hero-next-line" aria-hidden="true" />
              {copy.explore} <ArrowDown size={14} aria-hidden="true" />
            </a>
          </div>
        </section>

        <ModelRoutes locale={locale} />

        <section id="listen" className="site-container site-section listen-section" aria-labelledby="listen-title">
          <div className="section-lead" data-reveal="0">
            <div>
              <p className="site-kicker">{copy.listen}</p>
              <h2 id="listen-title">{copy.demo}</h2>
            </div>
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

        <PracticeExamples locale={locale} />

        <section id="features" className="site-container site-section features-section" aria-labelledby="features-title">
          <div className="section-lead" data-reveal="0">
            <div>
              <h2 id="features-title">{copy.workbench}</h2>
            </div>
            <p>{copy.workbenchDescription}</p>
          </div>
          <div className="features-grid">
            <article className="feature-card" data-reveal="0">
              <span className="feature-icon"><FolderOpen size={21} aria-hidden="true" /></span>
              <h3>{copy.localProjects}</h3>
              <p>{copy.localDescription}</p>
            </article>
            <article className="feature-card" data-reveal="55">
              <span className="feature-icon"><GitBranch size={21} aria-hidden="true" /></span>
              <h3>{copy.versions}</h3>
              <p>{copy.versionsDescription}</p>
            </article>
            <article className="feature-card" data-reveal="100">
              <span className="feature-icon"><ArrowUpRight size={21} aria-hidden="true" /></span>
              <h3>{copy.exports}</h3>
              <p>{copy.exportsDescription}</p>
              <ul className="format-list" aria-label={copy.formats}>
                <li>Guitar Pro</li><li>MIDI</li><li>WAV</li><li>JSON</li>
              </ul>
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
              {siteLinks.download ? (
                <Button asChild variant="default" className="site-cta site-cta-download">
                  <a href={siteLinks.download} target="_blank" rel="noreferrer">{copy.download} <ArrowDownToLine size={18} aria-hidden="true" /></a>
                </Button>
              ) : <p className="download-status">{copy.downloadUnavailable}</p>}
              {siteLinks.source ? <a className="site-text-link" href={siteLinks.source} target="_blank" rel="noreferrer" data-motion-link>{copy.viewSource} <ArrowUpRight size={16} aria-hidden="true" /></a> : (
                <a className="site-text-link" href="#listen" data-motion-link>{copy.backToDemo} <ArrowUpRight size={16} aria-hidden="true" /></a>
              )}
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
                <p>{answer}</p>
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
          <a href="#top">{copy.top} <ArrowUpRight size={14} aria-hidden="true" /></a>
        </nav>
        <small>© 2026 OpenMusic</small>
      </footer>
    </HomeMotion>
  );
}
