import { homeCopy } from '../lib/home-copy';
import type { SiteLocale } from '../lib/locale';

const chapters = {
  practice: ['01', 'practice'],
  workflow: ['02', 'songwriting'],
  workspace: ['03', 'workspace'],
} as const;

export function ScenarioHeading({ locale, section, title }: {
  locale: SiteLocale;
  section: keyof typeof chapters;
  title: string;
}) {
  const [number, label] = chapters[section];
  return <div>
    <span className="scenario-label"><span aria-hidden="true">{number}</span>{homeCopy[locale][label]}</span>
    <h2 id={section + '-title'}>{title}</h2>
  </div>;
}
