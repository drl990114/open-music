export function normalizeSearch(value: string, language = 'en') {
  return value.normalize('NFKC').toLocaleLowerCase(language);
}
