import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SCORE_IMPORT_EXTENSIONS } from '../apps/desktop/src/shared/file-formats';
import { WorkspaceFiles } from '../apps/website/src/components/workspace-files';

it.each(['zh-CN', 'en'] as const)('keeps the native file guide aligned with desktop formats in %s', locale => {
  const document = new JSDOM(renderToStaticMarkup(<WorkspaceFiles locale={locale} />)).window.document;
  const section = document.querySelector('#features')!;
  expect(document.getElementById(section.getAttribute('aria-labelledby')!)?.tagName).toBe('H2');
  expect(section.querySelector('code')?.textContent).toBe('.openmusic');
  const details = section.querySelector('details')!;
  expect(details.open).toBe(false);
  details.querySelector('summary')!.click();
  expect(details.open).toBe(true);
  const [scoreImport, scoreExport, songOutput, history] = [...details.querySelectorAll('dd')].map(node => node.textContent);
  for (const extension of SCORE_IMPORT_EXTENSIONS) {
    expect(scoreImport.toLowerCase()).toContain(extension.startsWith('gp') ? '.' + extension : extension);
  }
  for (const format of ['Guitar Pro', 'JSON', 'MIDI', 'WAV']) expect(scoreExport).toContain(format);
  expect(scoreExport).not.toMatch(/ABC|FLAC/);
  expect(songOutput).toMatch(/YuE2-Turbo.*FLAC/);
  expect(songOutput).toMatch(locale === 'en' ? /if the take includes ABC/i : /附带 ABC 时/);
  expect(history).toMatch(locale === 'en' ? /new revision.*earlier ones/i : /新版本.*记录都保留/);
});
