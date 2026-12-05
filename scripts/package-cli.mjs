import { chmod, copyFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

// Keep the deb/AppImage desktop entry while serving terminal commands before
// Chromium starts, including on machines without a running display server.
export default async function afterPack({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'linux') return;
  const executable = join(appOutDir, packager.executableName);
  await rename(executable, join(appOutDir, 'openmusic-desktop'));
  await copyFile(new URL('../assets/cli/linux-entry', import.meta.url), executable);
  await chmod(executable, 0o755);
}
