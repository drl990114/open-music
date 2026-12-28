import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expectedReleaseAssets, parseReleaseTag, updateManifestName, validateUpdateManifest } from './release.mjs';
import { sparkleFeedName, verifySparkleFeed } from './sparkle-feed.mjs';

const checksumName = 'SHA256SUMS';
const notesStart = '<!-- openmusic-downloads:start -->';
const notesEnd = '<!-- openmusic-downloads:end -->';

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function validateAssets(directory, installerNames) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Release assets must be in a real directory, not a symlink.');
  const names = [...installerNames, checksumName];
  const actual = (await readdir(directory)).sort();
  if (actual.join('\n') !== [...names].sort().join('\n'))
    throw new Error('Release assets must contain exactly the expected release files and SHA256SUMS.');
  const files = new Map();
  for (const name of names) {
    const path = join(directory, name), stat = await lstat(path);
    if (!stat.isFile() || stat.size === 0) throw new Error(`Release asset must be a non-empty regular file, not a symlink: ${name}`);
    files.set(name, { path, size: stat.size });
  }
  const contents = await readFile(files.get(checksumName).path, 'utf8');
  const checksums = new Map();
  for (const line of contents.trimEnd().split(/\r?\n/)) {
    const match = /^([a-fA-F0-9]{64}) [ *](.+)$/.exec(line);
    if (!match || !installerNames.includes(match[2]) || checksums.has(match[2]))
      throw new Error('SHA256SUMS must list each expected installer exactly once, without other paths.');
    checksums.set(match[2], match[1].toLowerCase());
  }
  if (checksums.size !== installerNames.length) throw new Error('SHA256SUMS is missing an expected installer.');
  for (const name of installerNames) {
    const file = files.get(name);
    file.sha256 = await hashFile(file.path);
    if (file.sha256 !== checksums.get(name)) throw new Error(`SHA256SUMS mismatch: ${name}`);
  }
  files.get(checksumName).sha256 = createHash('sha256').update(contents).digest('hex');
  return files;
}

async function allPages(endpoint, parameters) {
  const results = [];
  for (let page = 1; ; page++) {
    const { data } = await endpoint({ ...parameters, per_page: 100, page });
    results.push(...data);
    if (data.length < 100) return results;
  }
}

async function findRelease(repos, repository, tag) {
  try { return (await repos.getReleaseByTag({ ...repository, tag })).data; }
  catch (error) { if (error.status !== 404) throw error; }
  // The tag endpoint documents published releases. Authenticated listings also
  // include drafts, which must be resumed rather than duplicated after a failure.
  const matches = (await allPages(repos.listReleases, repository)).filter(release => release.tag_name === tag);
  if (matches.length > 1) throw new Error(`Multiple releases exist for ${tag}; refusing to choose a draft.`);
  return matches[0];
}

function validateRemoteAssets(assets, files, { complete = false, compareLocal = false } = {}) {
  const seen = new Set();
  for (const asset of assets) {
    if (!files.has(asset.name)) throw new Error(`Unexpected release asset ${asset.name}; refusing to delete unknown files or publish.`);
    if (seen.has(asset.name)) throw new Error(`Duplicate release asset: ${asset.name}`);
    seen.add(asset.name);
    if (!complete) continue;
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.state !== 'uploaded')
      throw new Error(`Release asset is not completely uploaded: ${asset.name}`);
    const file = files.get(asset.name);
    if (compareLocal && (asset.size !== file.size || (asset.digest && asset.digest !== `sha256:${file.sha256}`)))
      throw new Error(`Uploaded release asset does not match the validated file: ${asset.name}`);
  }
  if (complete && seen.size !== files.size) throw new Error('Release is incomplete: one or more expected installers or SHA256SUMS are missing.');
}

function releaseNotes(tag, signing, updates, changes, sparkle) {
  const macStatus = !signing.mac
    ? 'macOS builds are ad-hoc signed, without a Developer ID certificate or Apple notarization. Gatekeeper may block these downloads.'
    : signing.macNotarized
      ? 'macOS builds are Developer ID signed; CI ran electron-builder Apple notarization.'
      : 'macOS builds are Developer ID signed but have not been notarized by Apple. Gatekeeper may block these downloads.';
  const windowsStatus = signing.windows
    ? 'Windows builds are certificate signed. SmartScreen reputation warnings may still appear.'
    : 'Windows builds are not code signed. Windows or SmartScreen may warn or block installation.';
  const updateStatus = sparkle
    ? 'macOS uses Sparkle to verify and install signed updates. If your previous Mac version only supports manual updates, install this version manually once. Windows and Linux continue to use electron-updater.'
    : updates
      ? 'This release includes electron-updater metadata for in-app updates. Mac builds without Developer ID signing use manual downloads.'
      : 'This release provides manual downloads.';
  return `${notesStart}
${changes}

## Downloads

- **macOS Apple Silicon:** choose the \`mac-arm64.dmg\` installer or \`mac-arm64.zip\` archive.
- **macOS Intel:** choose the \`mac-x64.dmg\` installer or \`mac-x64.zip\` archive.
- **Windows x64:** choose the \`win-x64-setup.exe\` installer.
- **Linux x64:** choose the \`linux-x86_64.AppImage\` portable app or \`linux-amd64.deb\` Debian/Ubuntu package.

All installers include version \`${tag.slice(1)}\`. ${updateStatus}

## Signing

${macStatus}

${windowsStatus}

## Verify downloads

Download \`SHA256SUMS\` alongside the installers. From that directory, use \`sha256sum --check --ignore-missing SHA256SUMS\` on Linux. On macOS use \`shasum -a 256 <downloaded-file>\`, or in PowerShell use \`Get-FileHash <downloaded-file> -Algorithm SHA256\`, and compare the result with the matching filename in \`SHA256SUMS\`. Checksums verify file integrity; they do not replace publisher signing.

Published assets are never replaced by this workflow. A rerun only checks that the published asset names are complete and their uploads are non-empty; it does not compare rebuilt binaries with published files.
${notesEnd}`;
}

function withReleaseNotes(body, notes) {
  const start = body?.indexOf(notesStart) ?? -1;
  const end = body?.indexOf(notesEnd, start) ?? -1;
  if (start >= 0 && end >= start) return `${body.slice(0, start)}${notes}${body.slice(end + notesEnd.length)}`;
  return body ? `${notes}\n\n${body}` : notes;
}

/** All remote mutations are confined to a draft; a failed upload remains resumable. */
export async function publishRelease({ github, sourceGithub = github, repository, sourceRepository = repository, updateRepository, commitNotes, updateNotes, tag, version, prerelease, sha, assetsDirectory, signing = {}, sparklePublicKey }) {
  const identity = parseReleaseTag(tag);
  if (identity.version !== version || identity.prerelease !== prerelease)
    throw new Error('Release tag, version and prerelease flag must agree.');
  for (const candidate of [repository, sourceRepository]) {
    if (!candidate || typeof candidate.owner !== 'string' || typeof candidate.repo !== 'string'
      || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(candidate.owner)
      || !/^[A-Za-z0-9_.-]{1,100}$/.test(candidate.repo) || ['.', '..'].includes(candidate.repo))
      throw new Error('A valid GitHub owner and repository are required.');
  }
  if (updateRepository && updateRepository !== `${repository.owner}/${repository.repo}`)
    throw new Error('The update feed repository must match the release destination.');
  const crossRepository = `${repository.owner}/${repository.repo}`.toLowerCase() !== `${sourceRepository.owner}/${sourceRepository.repo}`.toLowerCase();
  if (crossRepository && !updateRepository) throw new Error('Cross-repository publishing requires UPDATE_REPOSITORY.');
  if (!crossRepository && !commitNotes?.trim()) throw new Error('Missing git-cliff release notes.');
  if (updateRepository && !updateNotes?.trim()) throw new Error('Missing CHANGELOG.md update notes.');
  if (typeof sha !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw new Error('A full Git commit SHA is required.');
  const signingStatus = { mac: false, windows: false, macNotarized: false, ...signing };
  if (Object.values(signingStatus).some(value => typeof value !== 'boolean')) throw new Error('Signing flags must be boolean.');
  if (signingStatus.macNotarized && !signingStatus.mac) throw new Error('macOS notarization requires Developer ID signing.');
  const sparkle = !!updateRepository && !prerelease && !!sparklePublicKey;
  const files = await validateAssets(assetsDirectory, expectedReleaseAssets(tag, undefined, !!updateRepository, sparkle));
  if (updateRepository) {
    for (const platform of ['mac', 'win', 'linux']) {
      const manifest = await validateUpdateManifest({ tag, platform,
        manifestPaths: [join(assetsDirectory, updateManifestName(tag, platform))],
        files: new Map([...files].map(([name, file]) => [name, file.path])),
        expectedInstallers: expectedReleaseAssets(tag).filter(name => name.includes(`-${platform}-`)) });
      if (manifest.releaseNotes !== updateNotes) throw new Error(`${platform} update notes do not match CHANGELOG.md for ${version}.`);
    }
  }
  if (sparkle) {
    for (const arch of ['arm64', 'x64']) {
      await verifySparkleFeed({
        tag, arch, repository: updateRepository, publicKey: sparklePublicKey, releaseNotes: updateNotes,
        archivePath: join(assetsDirectory, `OpenMusic-${version}-mac-${arch}.zip`),
        outputPath: join(assetsDirectory, sparkleFeedName(arch)),
      });
    }
  }
  const repos = github.rest.repos;
  const sourceMarker = `<!-- openmusic-source:${sourceRepository.owner}/${sourceRepository.repo}@${sha} -->`;
  const changes = crossRepository ? `## What's Changed\n\n${updateNotes.trim()}` : commitNotes.trim();
  const notes = releaseNotes(tag, signingStatus, !!updateRepository, changes, sparkle).replace(notesEnd, `${crossRepository ? `${sourceMarker}\n` : ''}${notesEnd}`);
  const verifyTag = async () => {
    const { data } = await sourceGithub.rest.repos.getCommit({ ...sourceRepository, ref: `refs/tags/${tag}` });
    if (data.sha !== sha) throw new Error(`Release tag ${tag} points to a different commit than ${sha}.`);
  };
  await verifyTag();
  if (updateRepository) {
    const { data } = await repos.get(repository);
    if (data.private !== false || data.visibility && data.visibility !== 'public')
      throw new Error('UPDATE_REPOSITORY must be public; no client token is bundled.');
  }
  let release = await findRelease(repos, repository, tag);
  if (crossRepository && release && !release.body?.includes(sourceMarker))
    throw new Error('Existing destination release does not match the built source repository and commit.');
  if (!release) {
    // The existing tag determines the source. An explicit target_commitish can
    // require workflow write permission when releasing a tag older than main.
    release = (await repos.createRelease({ ...repository, tag_name: tag,
      // In a separate release-only repo GitHub creates a missing tag on that
      // repo's default branch. Never pass a private source SHA absent there.
      name: `OpenMusic ${tag}`, draft: true, prerelease, generate_release_notes: false, body: notes })).data;
  }
  const releaseId = release.id;
  const parameters = { ...repository, release_id: releaseId };
  const assets = await allPages(repos.listReleaseAssets, parameters);
  if (!release.draft) {
    // Rebuilds can differ because of timestamps/signing. Never replace public
    // assets or require their bytes/sizes to equal a later rebuild.
    validateRemoteAssets(assets, files, { complete: true });
    return { releaseId: release.id, url: release.html_url, alreadyPublished: true };
  }
  const assertDraft = current => {
    if (!current.draft || current.id !== releaseId || current.tag_name !== tag)
      throw new Error('Release is no longer the expected draft; refusing to change published assets.');
  };
  assertDraft(release);
  validateRemoteAssets(assets, files);
  for (const [name, file] of files) {
    const info = await lstat(file.path);
    if (!info.isFile() || info.size !== file.size) throw new Error(`Release asset changed after validation: ${name}`);
    const data = await readFile(file.path);
    if (createHash('sha256').update(data).digest('hex') !== file.sha256) throw new Error(`Release asset changed after validation: ${name}`);
    assertDraft((await repos.getRelease(parameters)).data);
    const existing = assets.find(asset => asset.name === name);
    if (existing) {
      await repos.deleteReleaseAsset({ ...repository, asset_id: existing.id });
      assertDraft((await repos.getRelease(parameters)).data);
    }
    const contentType = name.endsWith('.xml') ? 'application/xml' : 'application/octet-stream';
    await repos.uploadReleaseAsset({ ...parameters, name, data, headers: { 'content-type': contentType, 'content-length': data.length } });
  }
  validateRemoteAssets(await allPages(repos.listReleaseAssets, parameters), files, { complete: true, compareLocal: true });
  await verifyTag();
  release = (await repos.getRelease(parameters)).data;
  assertDraft(release);
  const { data: published } = await repos.updateRelease({ ...parameters, draft: false, prerelease,
    make_latest: prerelease ? 'false' : 'legacy', body: withReleaseNotes(release.body, notes) });
  return { releaseId: published.id, url: published.html_url, alreadyPublished: false };
}
