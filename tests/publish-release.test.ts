import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { expectedReleaseAssets, parseReleaseTag, updateManifestName } from '../scripts/release.mjs';
import { publishRelease, type ReleaseAsset, type ReleaseClient, type ReleaseRecord } from '../scripts/publish-release.mjs';
import { writeSparkleFeed } from '../scripts/sparkle-feed.mjs';

const roots: string[] = [];
const sha = 'a'.repeat(40), tag = 'v1.2.3';
const repository = { owner: 'open-music', repo: 'openmusic' };
const commitNotes = "## What's Changed\n\n### Features\n\n- A direct commit ([abc1234](https://github.com/open-music/openmusic/commit/abc1234))";
const updateNotes = '### 更新日志\n\n- 调整播放体验。';
type Repos = ReleaseClient['rest']['repos'];
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

async function fixture(releaseTag = tag) {
  const assetsDirectory = await mkdtemp(join(tmpdir(), 'openmusic-publish-'));
  roots.push(assetsDirectory);
  const names = expectedReleaseAssets(releaseTag);
  const assets: ReleaseAsset[] = [];
  let checksums = '';
  for (const name of names) {
    const contents = `installer ${name}`;
    await writeFile(join(assetsDirectory, name), contents);
    checksums += `${digest(contents)}  ${name}\n`;
    assets.push({ id: assets.length + 1, name, size: Buffer.byteLength(contents), state: 'uploaded', digest: `sha256:${digest(contents)}` });
  }
  await writeFile(join(assetsDirectory, 'SHA256SUMS'), checksums);
  assets.push({ id: 8, name: 'SHA256SUMS', size: Buffer.byteLength(checksums), state: 'uploaded', digest: `sha256:${digest(checksums)}` });
  return { input: { repository, ...parseReleaseTag(releaseTag), sha, assetsDirectory, commitNotes }, names, assets, checksums };
}

function releaseRecord(options: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return { id: 10, tag_name: tag, target_commitish: 'main', draft: true,
    html_url: 'https://github.com/open-music/openmusic/releases/tag/v1.2.3', body: 'User release notes', ...options };
}

function mockGithub(options: { release?: ReleaseRecord; assets?: ReleaseAsset[]; invisibleDraft?: boolean; failUploadAt?: number } = {}) {
  let release = options.release ? { ...options.release } : undefined;
  let assets = options.assets?.map(asset => ({ ...asset })) ?? [];
  let uploads = 0;
  const events: string[] = [];
  const notFound = () => Object.assign(new Error('Not found'), { status: 404 });
  const repos = {
    get: vi.fn<Repos['get']>(async () => ({ data: { private: false, visibility: 'public' } })),
    getCommit: vi.fn<Repos['getCommit']>(async () => ({ data: { sha } })),
    getReleaseByTag: vi.fn<Repos['getReleaseByTag']>(async () => {
      if (!release || options.invisibleDraft) throw notFound();
      return { data: { ...release } };
    }),
    listReleases: vi.fn<Repos['listReleases']>(async ({ page, per_page }) => ({ data: release && page === 1 && per_page > 0 ? [{ ...release }] : [] })),
    getRelease: vi.fn<Repos['getRelease']>(async () => {
      if (!release) throw notFound();
      return { data: { ...release } };
    }),
    createRelease: vi.fn<Repos['createRelease']>(async input => {
      events.push('create');
      release = releaseRecord(input);
      return { data: { ...release } };
    }),
    listReleaseAssets: vi.fn<Repos['listReleaseAssets']>(async ({ page, per_page }) => ({ data: assets.slice((page - 1) * per_page, page * per_page) })),
    deleteReleaseAsset: vi.fn<Repos['deleteReleaseAsset']>(async ({ asset_id }) => {
      expect(release?.draft).toBe(true);
      events.push(`delete:${asset_id}`);
      assets = assets.filter(asset => asset.id !== asset_id);
      return {};
    }),
    uploadReleaseAsset: vi.fn<Repos['uploadReleaseAsset']>(async input => {
      expect(release?.draft).toBe(true);
      events.push(`upload:${input.name}`);
      if (++uploads === options.failUploadAt) throw new Error('Simulated upload failure');
      assets.push({ id: 100 + uploads, name: input.name, size: input.data.length, state: 'uploaded', digest: `sha256:${digest(input.data)}` });
      return {};
    }),
    updateRelease: vi.fn<Repos['updateRelease']>(async input => {
      expect(release?.draft).toBe(true);
      events.push('publish');
      release = { ...release!, ...input };
      return { data: { ...release } };
    }),
  };
  return { github: { rest: { repos } }, repos, events, get release() { return release; }, get assets() { return assets; } };
}

function expectNoMutations(mock: ReturnType<typeof mockGithub>) {
  expect(mock.repos.createRelease).not.toHaveBeenCalled();
  expect(mock.repos.deleteReleaseAsset).not.toHaveBeenCalled();
  expect(mock.repos.uploadReleaseAsset).not.toHaveBeenCalled();
  expect(mock.repos.updateRelease).not.toHaveBeenCalled();
}

afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

it('checks the release commit on every native build runner before packaging', async () => {
  const workflow = load(await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')) as {
    jobs: {
      quality: { uses: string; with: { ref: string; runners: string } };
      build: { needs: string[]; strategy: { matrix: { include: { os: string }[] } } };
    };
  };
  const { quality, build } = workflow.jobs;
  expect(quality.uses).toBe('./.github/workflows/check.yml');
  expect(quality.with.ref).toBe('${{ needs.version.outputs.sha }}');
  expect(JSON.parse(quality.with.runners).sort()).toEqual(build.strategy.matrix.include.map(target => target.os).sort());
  expect(build.needs).toContain('quality');
});

it('exposes the Sparkle private key only to a separate stable-release signing step after artifact validation', async () => {
  type Step = { run?: string; if?: string; env?: Record<string, string>; with?: { script?: string } };
  type Job = { env?: Record<string, string>; steps: Step[] };
  const text = await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const { build, publish } = (load(text) as { jobs: Record<string, Job> }).jobs;
  const bridge = build.steps.findIndex(step => step.run?.includes('npm run sparkle:prepare'));
  expect(build.env?.SPARKLE_PUBLIC_KEY).toContain("matrix.platform == 'mac'");
  expect(build.steps[bridge].if).toBe("env.SPARKLE_PUBLIC_KEY != ''");
  expect(build.steps[bridge].run).toContain('--arch "$RELEASE_ARCH"');
  expect(bridge).toBeLessThan(build.steps.findIndex(step => step.run === 'node scripts/release.mjs prepare'));
  expect(text.match(/secrets\.SPARKLE_PRIVATE_KEY/g)).toHaveLength(1);
  expect(publish.env?.SPARKLE_PUBLIC_KEY).toBe('${{ needs.version.outputs.sparkle_public_key }}');
  const collect = publish.steps.findIndex(step => step.run === 'node scripts/release.mjs collect');
  const sign = publish.steps.findIndex(step => step.run === 'node scripts/release.mjs sign-sparkle');
  const upload = publish.steps.findIndex(step => step.with?.script?.includes('await publishRelease('));
  expect(collect).toBeGreaterThan(-1);
  expect(sign).toBeGreaterThan(collect);
  expect(sign).toBeLessThan(upload);
  expect(publish.steps[sign].if).toContain("needs.version.outputs.prerelease == 'false'");
  expect(publish.steps[sign].if).toContain("env.SPARKLE_PUBLIC_KEY != ''");
  expect(publish.steps[sign].env?.SPARKLE_PRIVATE_KEY).toBe('${{ secrets.SPARKLE_PRIVATE_KEY }}');
  expect(publish.steps[upload].with?.script).toContain('sparklePublicKey: process.env.SPARKLE_PUBLIC_KEY');
});

it('generates commit notes only from the checked source history and keeps the updater input separate', async () => {
  const workflow = load(await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')) as {
    jobs: { publish: { steps: { uses?: string; run?: string; if?: string; with?: Record<string, unknown> }[] } };
  };
  const { steps } = workflow.jobs.publish;
  const checkout = steps.find(step => step.uses?.startsWith('actions/checkout@'));
  const notes = steps.find(step => step.run?.startsWith('bash scripts/commit-notes.sh'));
  const publish = steps.find(step => step.uses?.startsWith('actions/github-script@'));
  expect(checkout?.with).toMatchObject({ ref: '${{ needs.version.outputs.sha }}', 'fetch-depth': 0 });
  expect(notes?.if).toBe("env.UPDATE_REPOSITORY == '' || env.UPDATE_REPOSITORY == github.repository");
  expect(steps.indexOf(notes!)).toBeLessThan(steps.indexOf(publish!));
  expect(publish?.with?.script).toContain("crossRepository ? undefined : await readFile('release-changes.md'");
  expect(publish?.with?.script).toContain("readReleaseNotes('CHANGELOG.md', process.env.RELEASE_VERSION)");
});

describe('draft-first GitHub release publishing', () => {
  it('uploads all validated files sequentially and publishes a stable draft only after the final inventory check', async () => {
    const f = await fixture(), mock = mockGithub();
    const result = await publishRelease({ ...f.input, github: mock.github });
    expect(result).toEqual({ releaseId: 10, url: releaseRecord().html_url, alreadyPublished: false });
    expect(mock.repos.getCommit).toHaveBeenCalledWith({ ...repository, ref: `refs/tags/${tag}` });
    expect(mock.repos.getCommit.mock.invocationCallOrder[0]).toBeLessThan(mock.repos.createRelease.mock.invocationCallOrder[0]);
    expect(mock.repos.createRelease).toHaveBeenCalledWith(expect.objectContaining({ ...repository, tag_name: tag,
      name: `OpenMusic ${tag}`, draft: true, prerelease: false, generate_release_notes: false }));
    expect(mock.repos.createRelease.mock.calls[0][0]).not.toHaveProperty('target_commitish');
    expect(mock.events).toEqual(['create', ...[...f.names, 'SHA256SUMS'].map(name => `upload:${name}`), 'publish']);
    expect(mock.repos.listReleaseAssets).toHaveBeenCalledTimes(2);
    expect(mock.repos.listReleaseAssets.mock.invocationCallOrder[1]).toBeLessThan(mock.repos.updateRelease.mock.invocationCallOrder[0]);
    expect(mock.repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ draft: false, prerelease: false, make_latest: 'legacy' }));
    expect(mock.repos.deleteReleaseAsset).not.toHaveBeenCalled();
    expect(mock.release?.body).toContain('ad-hoc signed');
    expect(mock.release?.body).toContain('Windows builds are not code signed');
    expect(mock.release?.body).toContain('`linux-x86_64.AppImage`');
    expect(mock.release?.body).toContain('`linux-amd64.deb`');
    expect(mock.release?.body).toContain(commitNotes);
    expect(mock.release!.body!.indexOf(commitNotes)).toBeLessThan(mock.release!.body!.indexOf('## Downloads'));
    for (const [input] of mock.repos.uploadReleaseAsset.mock.calls) {
      expect(Buffer.isBuffer(input.data)).toBe(true);
      expect(input.headers['content-length']).toBe(input.data.length);
    }
  });

  it('keeps prereleases out of latest and describes configured signing and notarization without claiming SmartScreen trust', async () => {
    const f = await fixture('v1.2.3-rc.1'), mock = mockGithub();
    await publishRelease({ ...f.input, github: mock.github, signing: { mac: true, windows: true, macNotarized: true } });
    expect(mock.repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ prerelease: true, make_latest: 'false' }));
    expect(mock.release?.body).toContain('CI ran electron-builder Apple notarization');
    expect(mock.release?.body).toContain('SmartScreen reputation warnings may still appear');
  });

  it('leaves a partially uploaded draft after an upload error', async () => {
    const f = await fixture(), mock = mockGithub({ failUploadAt: 3 });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('Simulated upload failure');
    expect(mock.release?.draft).toBe(true);
    expect(mock.assets).toHaveLength(2);
    expect(mock.repos.updateRelease).not.toHaveBeenCalled();
  });

  it('finds an existing draft through authenticated listings and replaces only its same-name assets', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord(), assets: f.assets.slice(0, 2), invisibleDraft: true });
    await publishRelease({ ...f.input, github: mock.github, signing: { mac: true } });
    expect(mock.repos.listReleases).toHaveBeenCalledWith({ ...repository, page: 1, per_page: 100 });
    expect(mock.repos.createRelease).not.toHaveBeenCalled();
    expect(mock.repos.deleteReleaseAsset.mock.calls.map(([input]) => input.asset_id)).toEqual([1, 2]);
    expect(mock.assets).toHaveLength(8);
    expect(mock.release?.body).toContain('Developer ID signed but have not been notarized');
    expect(mock.release?.body).toContain('User release notes');
  });

  it('replaces the managed notes once when resuming and preserves manual credits', async () => {
    const f = await fixture(), failed = mockGithub({ failUploadAt: 2 });
    await expect(publishRelease({ ...f.input, github: failed.github })).rejects.toThrow();
    const resumed = mockGithub({ release: releaseRecord({ body: 'Thank you!\n' + failed.release?.body + '\nFollow-up' }), assets: failed.assets });
    await publishRelease({ ...f.input, github: resumed.github });
    expect(resumed.release?.body?.match(/## Downloads/g)).toHaveLength(1);
    expect(resumed.release?.body?.match(/## What's Changed/g)).toHaveLength(1);
    expect(resumed.release?.body).toContain(commitNotes);
    expect(resumed.release?.body).toMatch(/^Thank you![\s\S]*Follow-up$/);
  });

  it('does not create a same-repository draft without generated notes', async () => {
    const f = await fixture(), mock = mockGithub();
    await expect(publishRelease({ ...f.input, github: mock.github, commitNotes: '   ' })).rejects.toThrow('git-cliff');
    expectNoMutations(mock);
  });

  it('rejects a tag that no longer points to the built commit before changing its draft', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord(), assets: f.assets });
    mock.repos.getCommit.mockResolvedValue({ data: { sha: 'b'.repeat(40) } });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('different commit');
    expectNoMutations(mock);
  });

  it('requires an existing tag before creating a draft', async () => {
    const f = await fixture(), mock = mockGithub();
    mock.repos.getCommit.mockRejectedValue(Object.assign(new Error('Tag not found'), { status: 404 }));
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('Tag not found');
    expectNoMutations(mock);
  });

  it('leaves the draft unpublished if the tag moves during uploads', async () => {
    const f = await fixture(), mock = mockGithub();
    mock.repos.getCommit.mockResolvedValueOnce({ data: { sha } }).mockResolvedValueOnce({ data: { sha: 'b'.repeat(40) } });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('different commit');
    expect(mock.assets).toHaveLength(8);
    expect(mock.repos.updateRelease).not.toHaveBeenCalled();
  });

  it('skips a complete published release without comparing later rebuilt binary sizes or digests', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord({ draft: false }),
      assets: f.assets.map(asset => ({ ...asset, size: asset.size + 100, digest: `sha256:${'b'.repeat(64)}` })) });
    await expect(publishRelease({ ...f.input, github: mock.github })).resolves.toMatchObject({ alreadyPublished: true });
    expectNoMutations(mock);
  });

  it.each(['missing', 'empty', 'starter', 'duplicate'] as const)('refuses to modify a published release with %s assets', async failure => {
    const f = await fixture(), assets = f.assets.map(asset => ({ ...asset }));
    if (failure === 'missing') assets.pop();
    if (failure === 'empty') assets[0].size = 0;
    if (failure === 'starter') assets[0].state = 'starter';
    if (failure === 'duplicate') assets.push(assets[0]);
    const mock = mockGithub({ release: releaseRecord({ draft: false }), assets });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow();
    expectNoMutations(mock);
  });

  it('refuses unknown draft assets instead of deleting user attachments', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord(), assets: [{ id: 1, name: 'user-notes.txt', size: 20, state: 'uploaded' }] });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('Unexpected release asset user-notes.txt');
    expectNoMutations(mock);
  });

  it('fails closed if assets are missing or corrupted after upload', async () => {
    const f = await fixture();
    for (const finalAssets of [f.assets.slice(1), f.assets.map((asset, index) => index ? asset : { ...asset, digest: `sha256:${'f'.repeat(64)}` })]) {
      const mock = mockGithub();
      mock.repos.listReleaseAssets.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: finalAssets });
      await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow();
      expect(mock.release?.draft).toBe(true);
      expect(mock.repos.updateRelease).not.toHaveBeenCalled();
    }
  });

  it('stops if someone publishes the draft before uploads begin', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord() });
    mock.repos.getRelease.mockResolvedValue({ data: releaseRecord({ draft: false }) });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('no longer the expected draft');
    expectNoMutations(mock);
  });

  it('does not treat API permission failures as permission to create a release', async () => {
    const f = await fixture(), mock = mockGithub();
    mock.repos.getReleaseByTag.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('Forbidden');
    expect(mock.repos.listReleases).not.toHaveBeenCalled();
    expectNoMutations(mock);
  });

  it('paginates draft lookup instead of creating a second release when the draft is on a later page', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord(), invisibleDraft: true });
    mock.repos.listReleases.mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, index) => releaseRecord({ id: index + 100, tag_name: `v0.0.${index}` })) })
      .mockResolvedValueOnce({ data: [releaseRecord()] });
    await publishRelease({ ...f.input, github: mock.github });
    expect(mock.repos.listReleases).toHaveBeenLastCalledWith({ ...repository, per_page: 100, page: 2 });
    expect(mock.repos.createRelease).not.toHaveBeenCalled();
  });
});

describe('local release validation before GitHub access', () => {
  it.each(['missing', 'extra', 'empty', 'symlink', 'checksum mismatch', 'checksum missing', 'checksum duplicate', 'checksum path'] as const)('rejects %s assets without touching GitHub', async failure => {
    const f = await fixture(), mock = mockGithub(), path = join(f.input.assetsDirectory, f.names[0]);
    if (failure === 'missing') await rm(path);
    if (failure === 'extra') await writeFile(join(f.input.assetsDirectory, 'extra.txt'), 'extra');
    if (failure === 'empty') await writeFile(path, '');
    if (failure === 'symlink') { await rm(path); await symlink(join(f.input.assetsDirectory, f.names[1]), path); }
    if (failure === 'checksum mismatch') await writeFile(path, 'tampered binary');
    if (failure === 'checksum missing') await writeFile(join(f.input.assetsDirectory, 'SHA256SUMS'), f.checksums.split('\n').slice(1).join('\n'));
    if (failure === 'checksum duplicate') await writeFile(join(f.input.assetsDirectory, 'SHA256SUMS'), f.checksums + f.checksums.split('\n')[0] + '\n');
    if (failure === 'checksum path') await writeFile(join(f.input.assetsDirectory, 'SHA256SUMS'), f.checksums.replace(f.names[0], `../${f.names[0]}`));
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow();
    expect(mock.repos.getCommit).not.toHaveBeenCalled();
    expect(mock.repos.getReleaseByTag).not.toHaveBeenCalled();
    expectNoMutations(mock);
  });

  it('rejects a symlink assets directory', async () => {
    const f = await fixture(), mock = mockGithub(), link = `${f.input.assetsDirectory}-link`;
    roots.push(link);
    await symlink(f.input.assetsDirectory, link, 'dir');
    await expect(publishRelease({ ...f.input, github: mock.github, assetsDirectory: link })).rejects.toThrow('real directory');
    expect(mock.repos.getReleaseByTag).not.toHaveBeenCalled();
  });

  it('rejects inconsistent version, prerelease, commit, repository and notarization metadata', async () => {
    const f = await fixture(), mock = mockGithub();
    for (const invalid of [{ version: '1.2.4' }, { prerelease: true }, { sha: 'main' }, { repository: { owner: 'owner', repo: '../other' } }, { signing: { macNotarized: true } }]) {
      await expect(publishRelease({ ...f.input, github: mock.github, ...invalid })).rejects.toThrow();
    }
    expect(mock.repos.getReleaseByTag).not.toHaveBeenCalled();
  });

  it('detects a file changed after checksums were verified and does not publish', async () => {
    const f = await fixture(), mock = mockGithub({ release: releaseRecord() });
    const path = join(f.input.assetsDirectory, f.names[0]), content = await readFile(path, 'utf8');
    mock.repos.getReleaseByTag.mockImplementation(async () => {
      await writeFile(path, content.replace('installer', 'different'));
      return { data: releaseRecord() };
    });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('changed after validation');
    expectNoMutations(mock);
  });
});

async function updateFixture(releaseTag = tag) {
  const f = await fixture(releaseTag);
  const names = expectedReleaseAssets(releaseTag, undefined, true);
  for (const name of names.filter(name => name.endsWith('.blockmap'))) await writeFile(join(f.input.assetsDirectory, name), `blockmap ${name}`);
  for (const platform of ['mac', 'win', 'linux']) {
    const files = [];
    for (const url of f.names.filter(name => name.includes(`-${platform}-`))) {
      const bytes = await readFile(join(f.input.assetsDirectory, url));
      files.push({ url, sha512: createHash('sha512').update(bytes).digest('base64'), size: bytes.length });
    }
    await writeFile(join(f.input.assetsDirectory, updateManifestName(releaseTag, platform)), JSON.stringify({ version: f.input.version, releaseNotes: updateNotes, files, path: files[0].url, sha512: files[0].sha512 }));
  }
  let checksums = '';
  for (const name of names) checksums += `${digest(await readFile(join(f.input.assetsDirectory, name)))}  ${name}\n`;
  await writeFile(join(f.input.assetsDirectory, 'SHA256SUMS'), checksums);
  return { ...f, names, input: { ...f.input, updateNotes, updateRepository: `${repository.owner}/${repository.repo}` } };
}

describe('public release-only repository publishing', () => {
  const sourceRepository = { owner: 'private-owner', repo: 'source' };

  it('requires both signed feeds and verifies them independently of SHA256SUMS before creating a draft', async () => {
    const f = await updateFixture(), mock = mockGithub();
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const sparklePublicKey = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
    const input = { ...f.input, github: mock.github, sparklePublicKey };
    await expect(publishRelease(input)).rejects.toThrow('exactly the expected release files');
    const path = (file: string) => join(input.assetsDirectory, file);
    const names = expectedReleaseAssets(tag, undefined, true, true);
    const hashAll = async () => {
      let checksums = '';
      for (const name of names) checksums += `${digest(await readFile(path(name)))}  ${name}\n`;
      await writeFile(path('SHA256SUMS'), checksums);
    };
    for (const arch of ['arm64', 'x64']) {
      await writeSparkleFeed({ tag, arch, repository: input.updateRepository, publicKey: sparklePublicKey,
        privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
        archivePath: path(`OpenMusic-1.2.3-mac-${arch}.zip`), outputPath: path(`appcast-${arch}.xml`), releaseNotes: updateNotes });
    }
    const intel = await readFile(path('appcast-x64.xml'));
    await writeFile(path('appcast-x64.xml'), await readFile(path('appcast-arm64.xml')));
    await hashAll();
    await expect(publishRelease(input)).rejects.toThrow();
    expect(mock.repos.getCommit).not.toHaveBeenCalled();
    expectNoMutations(mock);
    await writeFile(path('appcast-x64.xml'), intel);
    await hashAll();
    await publishRelease(input);
    expect(mock.assets.map(asset => asset.name)).toEqual([...names, 'SHA256SUMS']);
    expect(mock.release?.body).toContain('macOS uses Sparkle');
    expect(mock.release?.body).toContain('ad-hoc signed');
    expect(mock.release?.body).not.toContain('automatic installation requires Developer ID');
  });

  it('publishes a complete stable feed in the public source repository with its own client', async () => {
    const f = await updateFixture(), mock = mockGithub();
    await publishRelease({ ...f.input, github: mock.github });
    expect(mock.release?.body).toContain(commitNotes);
    expect(mock.release?.body).not.toContain(updateNotes);
    expect(mock.repos.get).toHaveBeenCalledWith(repository);
    expect(mock.repos.getCommit).toHaveBeenCalledWith({ ...repository, ref: `refs/tags/${tag}` });
    expect(mock.assets.map(asset => asset.name).sort()).toEqual([...f.names, 'SHA256SUMS'].sort());
    expect(mock.assets.map(asset => asset.name)).toEqual(expect.arrayContaining(['latest.yml', 'latest-mac.yml', 'latest-linux.yml']));
    expect(mock.repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ draft: false, prerelease: false, make_latest: 'legacy' }));
  });

  it('checks source tags with the source client while allowing GitHub to create a missing destination tag', async () => {
    const f = await updateFixture(), target = mockGithub(), source = mockGithub();
    target.repos.getCommit.mockRejectedValue(new Error('Source SHA is absent in release-only repository'));
    await publishRelease({ ...f.input, github: target.github, sourceGithub: source.github, sourceRepository });
    expect(source.repos.getCommit).toHaveBeenCalledTimes(2);
    expect(source.repos.getCommit).toHaveBeenCalledWith({ ...sourceRepository, ref: `refs/tags/${tag}` });
    expect(target.repos.getCommit).not.toHaveBeenCalled();
    expect(target.repos.get).toHaveBeenCalledWith(repository);
    expect(target.repos.createRelease).toHaveBeenCalledWith(expect.objectContaining({ ...repository, tag_name: tag, generate_release_notes: false }));
    expect(target.repos.createRelease.mock.calls[0][0]).not.toHaveProperty('target_commitish');
    expect(target.assets).toHaveLength(f.names.length + 1);
    expect(target.release?.body).toContain(`openmusic-source:private-owner/source@${sha}`);
    expect(target.release?.body).toContain('electron-updater metadata');
    expect(target.release?.body).toContain(updateNotes);
    expect(target.release?.body).not.toContain(commitNotes);
    expect(target.repos.createRelease.mock.calls[0][0].body).not.toContain('A direct commit');
  });

  it('rejects notes that differ from the tagged changelog before contacting GitHub', async () => {
    const f = await updateFixture(), mock = mockGithub();
    await expect(publishRelease({ ...f.input, github: mock.github, updateNotes: 'Other version' })).rejects.toThrow('CHANGELOG.md');
    expect(mock.repos.getCommit).not.toHaveBeenCalled();
    expectNoMutations(mock);
  });

  it('keeps beta manifests out of the stable channel and marks the destination release as a prerelease', async () => {
    const f = await updateFixture('v1.2.3-beta.1'), mock = mockGithub();
    await publishRelease({ ...f.input, github: mock.github });
    expect(mock.assets.map(asset => asset.name)).toContain('beta.yml');
    expect(mock.assets.map(asset => asset.name)).not.toContain('latest.yml');
    expect(mock.repos.updateRelease).toHaveBeenCalledWith(expect.objectContaining({ prerelease: true, make_latest: 'false' }));
  });

  it('rejects private update destinations before creating or uploading a draft', async () => {
    const f = await updateFixture(), mock = mockGithub();
    mock.repos.get.mockResolvedValue({ data: { private: true } });
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('must be public');
    expectNoMutations(mock);
  });

  it('rejects a destination release belonging to a different source commit', async () => {
    const f = await updateFixture(), mock = mockGithub({ release: releaseRecord({ body: `<!-- openmusic-source:private-owner/source@${'b'.repeat(40)} -->` }) });
    await expect(publishRelease({ ...f.input, github: mock.github, sourceRepository })).rejects.toThrow('does not match');
    expectNoMutations(mock);
  });

  it('validates manifest hashes even when a corrupted manifest has a valid SHA256SUMS entry', async () => {
    const f = await updateFixture(), mock = mockGithub();
    const manifestName = updateManifestName(tag, 'win'), path = join(f.input.assetsDirectory, manifestName);
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    manifest.files[0].sha512 = 'invalid';
    await writeFile(path, JSON.stringify(manifest));
    let checksums = '';
    for (const name of f.names) checksums += `${digest(await readFile(join(f.input.assetsDirectory, name)))}  ${name}\n`;
    await writeFile(join(f.input.assetsDirectory, 'SHA256SUMS'), checksums);
    await expect(publishRelease({ ...f.input, github: mock.github })).rejects.toThrow('checksum or size');
    expect(mock.repos.getCommit).not.toHaveBeenCalled();
    expectNoMutations(mock);
  });

  it('rechecks the private source tag after all destination uploads', async () => {
    const f = await updateFixture(), target = mockGithub(), source = mockGithub();
    source.repos.getCommit.mockResolvedValueOnce({ data: { sha } }).mockResolvedValueOnce({ data: { sha: 'b'.repeat(40) } });
    await expect(publishRelease({ ...f.input, github: target.github, sourceGithub: source.github, sourceRepository })).rejects.toThrow('different commit');
    expect(target.assets).toHaveLength(f.names.length + 1);
    expect(target.repos.updateRelease).not.toHaveBeenCalled();
  });
});
