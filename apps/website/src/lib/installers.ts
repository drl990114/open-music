import { githubRepositoryUrl, officialReleaseUrl } from './site';

export const installerPlatforms = [
  {
    name: 'macOS',
    targets: [
      { arch: 'Apple Silicon (ARM64)', files: [{ format: 'DMG', suffix: 'mac-arm64.dmg' }, { format: 'ZIP', suffix: 'mac-arm64.zip' }] },
      { arch: 'Intel (x64)', files: [{ format: 'DMG', suffix: 'mac-x64.dmg' }, { format: 'ZIP', suffix: 'mac-x64.zip' }] },
    ],
  },
  { name: 'Windows', targets: [{ arch: 'x64', files: [{ format: 'EXE', suffix: 'win-x64-setup.exe' }] }] },
  {
    name: 'Linux',
    targets: [{ arch: 'x64', files: [{ format: 'AppImage', suffix: 'linux-x86_64.AppImage' }, { format: 'DEB', suffix: 'linux-amd64.deb' }] }],
  },
] as const;

type InstallerSuffix = (typeof installerPlatforms)[number]['targets'][number]['files'][number]['suffix'];
// One release tag may be re-uploaded. Only withdraw the exact archives whose
// published bytes were verified to fail at startup.
const failedLaunchChecksums: Readonly<Record<string, string>> = {
  'mac-arm64.dmg': 'f66d2904b7139457c668a1a487cbd209a0fd897f2c46eff2d117b4d1ab61ac4b',
  'mac-arm64.zip': 'cb6e29fe10209abdbd49199688fe4deecdb065b35932bbf5dacc8eaa047dfe18',
};
const knownSuffixes = new Set<string>();
for (const platform of installerPlatforms) {
  for (const target of platform.targets) {
    for (const file of target.files) knownSuffixes.add(file.suffix);
  }
}

export type InstallerRelease = {
  version: string;
  downloads: Partial<Record<InstallerSuffix, string>>;
  failedLaunch?: InstallerSuffix[];
};

export function readInstallerManifest(manifest: string): InstallerRelease | null {
  let release: InstallerRelease | null = null;
  for (const line of manifest.split(/\r?\n/)) {
    const record = /^([A-Fa-f\d]{64}) [ *](OpenMusic-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-(\S+))$/.exec(line);
    if (!record || !knownSuffixes.has(record[4])) continue;
    const [, digest, filename, version, suffix] = record;
    release ??= { version, downloads: {} };
    if (version !== release.version || suffix in release.downloads) return null;
    // Pin the link to the version displayed alongside it, even if a release lands while the page is open.
    release.downloads[suffix as InstallerSuffix] = `${githubRepositoryUrl}/releases/download/v${version}/${filename}`;
    if (version === '0.0.2' && failedLaunchChecksums[suffix] === digest.toLowerCase()) {
      (release.failedLaunch ??= []).push(suffix as InstallerSuffix);
    }
  }
  return release;
}

export async function latestInstallers(downloadUrl: string): Promise<InstallerRelease | null> {
  if (downloadUrl !== officialReleaseUrl) return null;
  try {
    const response = await fetch(`${officialReleaseUrl}/download/SHA256SUMS`, {
      next: { revalidate: 300 },
      // GitHub resolves the latest tag, then redirects the file to its asset CDN.
      signal: AbortSignal.timeout(15000),
    });
    return response.ok ? readInstallerManifest(await response.text()) : null;
  } catch {
    return null;
  }
}
