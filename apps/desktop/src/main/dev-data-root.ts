import { mkdirSync } from 'node:fs';
import { requireAbsoluteDirectory } from '../shared/workspace-paths';

/** Explicit isolated profiles for local development and native acceptance runs. */
export function configureDevelopmentDataRoot(app: { isPackaged: boolean; setPath(name: 'userData', path: string): void }, value = process.env.OPENMUSIC_DEV_USER_DATA) {
  if (app.isPackaged || value === undefined) return;
  const directory = requireAbsoluteDirectory(value);
  mkdirSync(directory, { recursive: true });
  app.setPath('userData', directory);
}
