import { Fragment, Suspense } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, CirclePlay } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { installerPlatforms, type InstallerRelease } from '../lib/installers';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { githubRepositoryUrl, officialReleaseUrl, type siteLinks } from '../lib/site';
import { InstallerPlatformChooser } from './installer-platform-chooser';
import styles from './download-section.module.css';

const labels = {
  'zh-CN': {
    intro: '第一次打开，可以先从内置示范曲练起。跟着谱面听贝斯，选两小节放慢练习。',
    guide: '看桌面操作演示', os: '选择操作系统', release: '正式版',
    all: 'GitHub 全部发行文件', mirror: '前往下载镜像', action: '下载',
    checking: '正在读取最新发行文件…', selectOnGitHub: '可在 GitHub 发行页按操作系统选择安装文件。',
    unavailable: '暂时无法读取安装包清单。可从 GitHub 发行页下载。',
    platform: {
      macOS: '在苹果菜单的「关于本机」中查看芯片或处理器。',
      Windows: '适用于使用 Intel 或 AMD 64 位处理器的电脑。',
      Linux: 'Debian 和 Ubuntu 可安装 DEB。其他发行版可为 AppImage 添加执行权限后运行。',
    },
    formats: { DMG: '磁盘映像', ZIP: '压缩应用', EXE: '安装程序', AppImage: '独立应用', DEB: '安装包' },
    failed: (formats: string) => `${formats} 首次打开会报错，安装包缺少 @langchain/core。`,
    alternative: '在线听作品，下载 Guitar Pro 曲谱',
    sourceGuide: '从源码运行（Node.js 24）', sourcePath: '/blob/main/README_CN.md#快速上手',
  },
  en: {
    intro: 'Start with the built-in demo. Follow the bass on the score, then slow down two bars to practice.',
    guide: 'Watch the desktop walkthrough', os: 'Choose your operating system', release: 'Stable',
    all: 'All release files on GitHub', mirror: 'Open download mirror', action: 'Download',
    checking: 'Checking the latest release…', selectOnGitHub: 'Choose the file for your operating system on GitHub Releases.',
    unavailable: 'The installer list is unavailable. Downloads are available on GitHub Releases.',
    platform: {
      macOS: 'Check the chip or processor under About This Mac in the Apple menu.',
      Windows: 'For PCs with a 64-bit Intel or AMD processor.',
      Linux: 'Choose DEB for Debian or Ubuntu. On other distributions, make the AppImage executable and run it.',
    },
    formats: { DMG: 'Disk image', ZIP: 'App archive', EXE: 'Installer', AppImage: 'Standalone app', DEB: 'Package' },
    failed: (formats: string) => `The app fails on first launch with ${formats} because @langchain/core is missing.`,
    alternative: 'Listen online and get the Guitar Pro scores',
    sourceGuide: 'Run from source with Node.js 24', sourcePath: '#get-started',
  },
} as const;

type DownloadProps = {
  locale: SiteLocale;
  release?: Promise<InstallerRelease | null>;
  links: Pick<typeof siteLinks, 'download' | 'source'>;
};

export function DownloadSection({ locale, release, links }: DownloadProps) {
  const text = labels[locale];
  const home = homeCopy[locale];
  const useMirror = links.download !== officialReleaseUrl;
  return (
    <section id="download" className="site-container site-section download-section" aria-labelledby="download-title">
      <div className={styles.stage} data-reveal="0">
        <div className={styles.intro}>
          <h2 id="download-title">{home.downloadTitle}</h2>
          <p>{text.intro}</p>
        </div>
        <div className={styles.sheet}>
          {useMirror ? (
            <Button asChild variant="default" className={styles.mirror}>
              <a href={links.download}><ArrowDownToLine size={17} aria-hidden="true" />{text.mirror}</a>
            </Button>
          ) : release ? (
            <Suspense fallback={<p className={styles.availability}>
              <span className={styles.checking}>{text.checking}</span><noscript>{text.selectOnGitHub}</noscript>
            </p>}>
              <InstallerChoices locale={locale} release={release} />
            </Suspense>
          ) : <p className={styles.availability}>{text.unavailable}</p>}
          <div className={styles.more}>
            <a href={officialReleaseUrl}>{text.all} <ArrowUpRight size={15} aria-hidden="true" /></a>
            {links.source ? <a href={links.source}>{home.viewSource} <ArrowUpRight size={15} aria-hidden="true" /></a> : null}
          </div>
        </div>
        <a href="#desktop-walkthrough" className={styles.guide}>
          <CirclePlay size={19} aria-hidden="true" />{text.guide}
        </a>
      </div>
    </section>
  );
}

async function InstallerChoices({ locale, release }: { locale: SiteLocale; release: Promise<InstallerRelease | null> }) {
  const text = labels[locale];
  const current = await release;
  if (!current) return <p className={styles.availability}>{text.unavailable}</p>;
  const platforms = installerPlatforms.filter(platform =>
    platform.targets.some(target => target.files.some(file => current.downloads[file.suffix])),
  );
  return (
    <InstallerPlatformChooser>
      <legend>{text.os} <span>{text.release} <bdi>v{current.version}</bdi></span></legend>
      {platforms.map(({ name }, index) => (
        <Fragment key={name}>
          <input type="radio" className={styles.radio} name="installer-platform" id={`download-${name}`}
            aria-controls={`installers-${name}`} defaultChecked={index === 0} />
          <label className={styles.tab} htmlFor={`download-${name}`}>{name}</label>
        </Fragment>
      ))}
      {platforms.map(({ name, targets }) => (
        <div className={styles.files} id={`installers-${name}`} data-platform={name} key={name}>
          <p className={styles.platformNote}>{text.platform[name]}</p>
          {targets.map(({ arch, files }) => {
            const available = files.filter(file => current.downloads[file.suffix]);
            if (!available.length) return null;
            const failed = available.filter(file => current.failedLaunch?.includes(file.suffix));
            const ready = available.filter(file => !current.failedLaunch?.includes(file.suffix));
            return (
              <div key={arch} className={styles.row}>
                <h3>{arch}</h3>
                {ready.length > 0 && <div className={styles.formats}>
                  {ready.map(({ format, suffix }) => (
                    <a key={suffix} href={current.downloads[suffix]}
                      aria-label={`${format} ${text.formats[format]} · ${text.action} OpenMusic ${current.version} · ${name} ${arch}`}>
                      <ArrowDownToLine size={15} aria-hidden="true" />
                      <strong>{format}</strong>{' '}<span>{text.formats[format]}</span>
                    </a>
                  ))}
                </div>}
                {failed.length > 0 && <div className={styles.packageNote}>
                  <p>{text.failed(failed.map(file => file.format).join(locale === 'en' ? ' and ' : '、'))}</p>
                  {!ready.length && <div className={styles.alternatives}>
                    <Link href={sitePath(locale, 'works')} className={styles.alternative}>
                      {text.alternative} <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                    <a href={githubRepositoryUrl + text.sourcePath}>{text.sourceGuide} <ArrowUpRight size={14} aria-hidden="true" /></a>
                  </div>}
                </div>}
              </div>
            );
          })}
        </div>
      ))}
    </InstallerPlatformChooser>
  );
}
