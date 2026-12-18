'use client';

import * as Menu from '@radix-ui/react-navigation-menu';
import { Button } from '@openmusic/ui';
import {
  ArrowDownToLine, ArrowRight, ArrowUpRight, BookOpen, ChevronDown, ChevronRight,
  CircleHelp, CirclePlay, FileMusic, FolderOpen, Guitar, Layers3, Menu as MenuIcon, Pause, Play, SlidersHorizontal, X,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { demo, formatDemoTime } from '../lib/demo';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { githubRepositoryUrl } from '../lib/site';
import { works, workPage } from '../lib/works';
import { FloatingDetails } from './floating-details';
import { LanguageSwitch } from './language-switch';
import './home-navigation.css';

const labels = {
  'zh-CN': {
    product: '使用场景', resources: '资源',
    practiceNote: '让 AI 按乐器和难度写练习曲',
    composeNote: '从一句想法或一段歌词开始',
    workspaceNote: '导入曲谱，分轨试听，循环跟练', video: '循环试听与版本恢复',
    play: '播放', pause: '暂停', all: '查看全部作品',
  },
  en: {
    product: 'Explore', resources: 'Resources',
    practiceNote: 'AI exercises for your level',
    composeNote: 'Start with an idea or lyrics',
    workspaceNote: 'Import, solo and loop your parts', video: 'Loop a passage and restore a take',
    play: 'Play', pause: 'Pause', all: 'Explore the collection',
  },
} as const;

function FeaturedRecording({ locale, mobile = false }: { locale: SiteLocale; mobile?: boolean }) {
  const text = labels[locale];
  const title = demo.titles[locale];
  const TrackLink = mobile ? 'a' : Menu.Link;
  return (
    <div className="nav-recording">
      <TrackLink href="#listen" className="nav-track">
        <span className="daybreak-print">
          {/* Match the hero request so WebKit reuses its preload for both copies. */}
          <Image src={demo.sleeveUrl} alt="" width={52} height={52} unoptimized loading="eager" fetchPriority="high" />
        </span>
        <span>{mobile && `${homeCopy[locale].listen} · `}{title}
          <small><bdi>{demo.arrangementModel}</bdi> · {formatDemoTime(demo.duration)}</small>
        </span>
      </TrackLink>
      {/* Submit the same player form so leaving the menu never interrupts playback. */}
      <Button variant="default" form="sample-play-form" type="submit" className="nav-play">
        <span><Play size={15} fill="currentColor" aria-hidden="true" /><span className="sr-only">{text.play} · {title}</span></span>
        <span><Pause size={15} fill="currentColor" aria-hidden="true" /><span className="sr-only">{text.pause} · {title}</span></span>
      </Button>
    </div>
  );
}

function ListeningMenu({ locale }: { locale: SiteLocale }) {
  return <>
    <FeaturedRecording locale={locale} />
    {works.map(work => (
      <Menu.Link key={work.slug} asChild>
        <Link className="nav-track" href={sitePath(locale, workPage(work.slug))}>
          <Image src={`/works/${work.slug}.webp`} alt="" width={42} height={42} />
          <span>{work.notes[locale].title}<small>{work.notes[locale].genre} · <bdi>{work.model}</bdi></small></span>
          <small>{work.duration}</small>
        </Link>
      </Menu.Link>
    ))}
    <Menu.Link asChild>
      <Link className="nav-collection" href={sitePath(locale, 'works')}>{labels[locale].all}<ArrowRight size={15} aria-hidden="true" /></Link>
    </Menu.Link>
  </>;
}

export function HomeNavigation({ locale }: { locale: SiteLocale }) {
  const [menu, setMenu] = useState('');
  const tools = useRef<HTMLDivElement>(null);
  const copy = homeCopy[locale];
  const text = labels[locale];
  const product = [
    { href: '#practice', title: copy.practice, note: text.practiceNote, icon: Guitar },
    { href: '#workflow', title: copy.songwriting, note: text.composeNote, icon: FileMusic },
    { href: '#workspace', title: copy.workspace, note: text.workspaceNote, icon: FolderOpen },
  ];
  const resources = [
    { href: '#workflow-compare', title: copy.compare, icon: Layers3 },
    { href: '#models', title: copy.models, icon: SlidersHorizontal },
    { href: '#faq', title: copy.faq, icon: CircleHelp },
    { href: sitePath(locale, 'credits'), title: copy.credits, icon: BookOpen },
  ];
  const source = <a href={githubRepositoryUrl} target="_blank" rel="noreferrer" aria-label={`GitHub · ${copy.source}`}>GitHub <ArrowUpRight size={14} aria-hidden="true" /></a>;

  function changeMenu(value: string) {
    // Hover can open a panel without triggering the language menu's outside click handler.
    const language = tools.current?.querySelector<HTMLDetailsElement>('.site-language[open]');
    if (value && language) language.open = false;
    setMenu(value);
  }

  return <Menu.Root className="main-nav" aria-label={copy.nav} delayDuration={110} skipDelayDuration={300}
    value={menu} onValueChange={changeMenu}>
    <div className="header-links">
      <Menu.List className="nav-list">
        <Menu.Item value="product">
          <Menu.Trigger className="nav-trigger">{text.product}<ChevronDown aria-hidden="true" size={14} /></Menu.Trigger>
          <Menu.Content className="nav-panel nav-product">
            <div>
              {product.map(({ href, title, note, icon: Icon }) => (
                <Menu.Link key={href} href={href} className="nav-row">
                  <Icon size={20} aria-hidden="true" /><span>{title}<small>{note}</small></span>
                </Menu.Link>
              ))}
            </div>
            <Menu.Link className="nav-feature" href="#desktop-walkthrough">
              <span className="nav-film">
                <Image src="/video/desktop-walkthrough.webp" width={240} height={152} alt="" />
                <Play size={16} fill="currentColor" aria-hidden="true" />
              </span>
              <span>{copy.watch}<ArrowRight size={15} aria-hidden="true" /></span>
              <small>{text.video}</small>
            </Menu.Link>
          </Menu.Content>
        </Menu.Item>
        <Menu.Item value="listen">
          <Menu.Trigger className="nav-trigger nav-listen">
            <span className="nav-levels" aria-hidden="true"><i /><i /><i /><i /></span>
            {copy.listen}<ChevronDown aria-hidden="true" size={14} />
          </Menu.Trigger>
          <Menu.Content className="nav-panel nav-music"><ListeningMenu locale={locale} /></Menu.Content>
        </Menu.Item>
        <Menu.Item value="resources">
          <Menu.Trigger className="nav-trigger">{text.resources}<ChevronDown aria-hidden="true" size={14} /></Menu.Trigger>
          <Menu.Content className="nav-panel nav-resources">
            {resources.map(({ href, title, icon: Icon }) => (
              <Menu.Link key={href} href={href} className="nav-row">
                <Icon size={18} aria-hidden="true" />{title}<ChevronRight size={14} aria-hidden="true" />
              </Menu.Link>
            ))}
          </Menu.Content>
        </Menu.Item>
        <Menu.Indicator className="nav-indicator" />
      </Menu.List>
      <div className="nav-popover"><Menu.Viewport className="nav-viewport" /></div>
    </div>
    <div className="header-tools" ref={tools} onFocusCapture={() => setMenu('')}>
      <div className="site-header-actions">{source}</div>
      <LanguageSwitch locale={locale} page="home" />
      <Button asChild variant="default" className="site-cta-nav">
        <a href="#download"><ArrowDownToLine size={16} aria-hidden="true" /><span>{copy.download}</span><span>{copy.getApp}</span></a>
      </Button>
      <FloatingDetails className="mobile-nav">
        <summary aria-label={copy.nav}><MenuIcon size={21} aria-hidden="true" /><X size={21} aria-hidden="true" /></summary>
        <div>
          <FeaturedRecording locale={locale} mobile />
          {[...product, { href: '#desktop-walkthrough', title: copy.watch, icon: CirclePlay }, ...resources].map(({ href, title, icon: Icon }) => (
            <a href={href} key={href}><Icon size={18} aria-hidden="true" />{title}<ChevronRight size={15} aria-hidden="true" /></a>
          ))}
          <div className="mobile-tools">{source}<LanguageSwitch locale={locale} page="home" /></div>
        </div>
      </FloatingDetails>
    </div>
  </Menu.Root>;
}
