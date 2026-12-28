// macOS only. Creates two disposable, independently packaged OpenMusic apps.
// All test-only paths and debugging switches live in the fixture entry point.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { build as compileFixture } from 'electron-vite';
import { prepareBuilderConfig } from './release.mjs';
import { sparkleFeedName, writeSparkleFeed, verifySparkleFeed } from './sparkle-feed.mjs';

assert.equal(process.platform, 'darwin');
const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const work = realpathSync(mkdtempSync(join(tmpdir(), 'OpenMusic-Sparkle-')));
const arch = process.arch;
const profile = join(work, 'profile');
const home = join(work, 'home');
const out = join(work, 'out');
const source = '0.3.1', target = '0.3.2';
const archivePath = join(work, `OpenMusic-${target}-mac-${arch}.zip`);
const outputPath = join(work, sparkleFeedName(arch));
const repository = 'local/openmusic-sparkle-test';
const productName = 'OpenMusic Sparkle Test';
const appId = 'app.openmusic.test.x' + randomUUID().replaceAll('-', '');
const { build } = JSON.parse(readFileSync('package.json', 'utf8'));
const keys = generateKeyPairSync('ed25519');
const publicKey = Buffer.from(keys.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const requests = [];
const tamper = process.argv.includes('--tamper');
let challenge = tamper ? 'feed' : 'valid';
const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://127.0.0.1').pathname;
  const isFeed = name === '/' + basename(outputPath);
  if (!isFeed && name !== '/' + basename(archivePath)) {
    res.writeHead(404).end();
    return;
  }
  requests.push([challenge, name]);
  console.log('Loopback GET', challenge, name);
  res.setHeader('Cache-Control', 'no-store');
  if (isFeed) {
    const xml = readFileSync(outputPath, 'utf8');
    res.setHeader('Content-Type', 'application/rss+xml');
    res.end(challenge === 'feed' ? xml.replace('OpenMusic', 'FakeMusic') : xml);
  } else {
    res.setHeader('Content-Length', statSync(archivePath).size);
    res.setHeader('Content-Type', 'application/zip');
    const stream = createReadStream(archivePath);
    if (challenge === 'zip') stream.once('data', chunk => { chunk[0] ^= 1; });
    stream.pipe(res);
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const downloadBaseUrl = `http://127.0.0.1:${server.address().port}/`;

async function packageApp(version) {
  const configPath = join(work, version + '.json');
  const config = await prepareBuilderConfig({ build: structuredClone(build), repository, updateRepository: repository,
    platform: 'mac', arch, sparklePublicKey: publicKey, tag: 'v' + version, outputPath: configPath });
  config.appId = appId;
  config.productName = productName;
  config.electronDist = resolve('node_modules/electron/dist');
  config.npmRebuild = false;
  config.mac.artifactName = basename(archivePath);
  config.directories.output = join(work, version);
  config.mac.files = config.mac.files.map(pattern => pattern === 'out/**/*' ? { from: out, to: 'out' } : pattern);
  config.extraMetadata.main = 'out/main/smoke.js';
  config.extraMetadata.version = version;
  config.mac.extendInfo.SUFeedURL = config.extraMetadata.openMusicUpdates.sparkleFeed = downloadBaseUrl + basename(outputPath);
  writeFileSync(configPath, JSON.stringify(config));
  execFileSync('node_modules/.bin/electron-builder', ['--config', configPath, '--mac', version === target ? 'zip' : 'dir', '--' + arch, '--publish', 'never'],
    { stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
  const app = join(config.directories.output, arch === 'arm64' ? 'mac-arm64' : 'mac', productName + '.app');
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  return app;
}

async function until(get, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await get();
    if (result) return result;
    await delay(150);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for ' + label);
}

const portPath = join(profile, 'DevToolsActivePort');
const stop = join(work, 'stop');
async function connect(version) {
  const marker = join(work, version + '.pid');
  await until(() => existsSync(marker) && existsSync(portPath), version + ' launch');
  const processInfo = JSON.parse(readFileSync(marker));
  console.log('Started', version, processInfo);
  assert.equal(processInfo.profile, profile);
  const [port, suffix] = readFileSync(portPath, 'utf8').trim().split('\n');
  const browser = await chromium.connectOverCDP('ws://127.0.0.1:' + port + suffix);
  const page = await until(() => browser.contexts()[0].pages().find(p => p.url().startsWith('openmusic://app/')), 'workspace');
  await page.waitForFunction(() => !!window.openMusic);
  const settings = await page.evaluate(() => window.openMusic.invoke('settings.get'));
  assert.equal(realpathSync(settings.projectsDirectory), join(profile, 'projects'));
  const project = await page.evaluate(async create => {
    const title = 'Sparkle session check';
    if (create) return (await window.openMusic.invoke('projects.create', { title, template: 'piano' })).project;
    const projects = await window.openMusic.invoke('projects.list');
    const saved = projects.find(item => item.title === title);
    if (saved) return (await window.openMusic.invoke('projects.open', { projectId: saved.id })).project;
  }, version === source);
  assert.ok(project?.id);
  return { page, ...processInfo, projectId: project.id };
}

async function phase(page, expected) {
  let previous;
  const result = await until(async () => {
    const state = await page.evaluate(() => window.openMusic.invoke('updates.getState'));
    if (previous !== state.phase) console.log('Update', state.currentVersion, state.phase, state.availableVersion, state.error);
    previous = state.phase;
    assert.equal(state.backgroundDownload, true, 'Sparkle was not loaded');
    if (state.phase === 'error' && expected !== 'error') throw new Error(state.error);
    if (state.phase === 'downloaded' && expected === 'error') throw new Error('Corrupt update accepted');
    return state.phase === expected && state;
  }, expected);
  return result;
}

let passed = false;
try {
  console.log('Isolated test directory', work, appId);
  mkdirSync(home);
  mkdirSync(profile);
  await compileFixture({ logLevel: 'error', build: { outDir: out } });
  // LaunchServices does not preserve the original CLI flags on a Sparkle restart.
  writeFileSync(join(out, 'main', 'smoke.js'), `
    import { app } from 'electron';
    import { existsSync, writeFileSync } from 'node:fs';
    const home = ${JSON.stringify(home)}, profile = ${JSON.stringify(profile)};
    process.env.HOME = home;
    delete process.env.ELECTRON_RENDERER_URL;
    app.setPath('home', home);
    app.setPath('userData', profile);
    app.setPath('sessionData', profile);
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
    app.commandLine.appendSwitch('remote-debugging-port', '0');
    app.commandLine.appendSwitch('mute-audio');
    writeFileSync(${JSON.stringify(work + '/')} + app.getVersion() + '.pid',
      JSON.stringify({ pid: process.pid, executable: process.execPath, profile: app.getPath('userData') }));
    setInterval(() => { if (existsSync(${JSON.stringify(stop)})) app.quit(); }, 300).unref();
    await import('./index.js');
  `);
  const destination = await packageApp(target);
  renameSync(join(work, target, basename(archivePath)), archivePath);
  rmSync(destination, { recursive: true });
  const installed = await packageApp(source);
  const execPath = join(installed, 'Contents', 'MacOS', productName);
  const feed = { arch, tag: 'v' + target, publicKey, repository, downloadBaseUrl, archivePath, outputPath,
    releaseNotes: 'OpenMusic 本机自动更新测试' };
  await writeSparkleFeed({ ...feed, privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') });
  await verifySparkleFeed(feed);
  const old = spawn(execPath, [], { cwd: work, stdio: 'inherit', env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } });
  const original = await connect(source);
  assert.equal(original.pid, old.pid);
  if (tamper) {
    await phase(original.page, 'error');
    assert.ok(requests.length && requests.every(([, name]) => name.endsWith('.xml')));
    for (challenge of ['zip', 'valid']) {
      await delay(600);
      await original.page.evaluate(() => window.openMusic.invoke('updates.check'));
      if (challenge === 'zip') {
        assert.equal((await phase(original.page, 'error')).availableVersion, target);
        assert.ok(requests.some(([mode, name]) => mode === 'zip' && name.endsWith('.zip')));
      }
    }
    console.log('PASS invalid feed and ZIP rejected');
  }
  const state = await phase(original.page, 'downloaded');
  assert.ok(requests.some(([mode, name]) => mode === 'valid' && name.endsWith('.zip')));
  assert.equal(state.availableVersion, target);
  assert.equal(state.releaseNotes, feed.releaseNotes);
  rmSync(portPath, { force: true });
  const action = original.page.locator('.om-update-toast').getByRole('button', { name: /保存并重启更新|Save and restart to update/ });
  await action.click({ timeout: 15000 });
  const updated = await connect(target);
  assert.notEqual(original.pid, updated.pid);
  assert.equal(realpathSync(updated.executable), realpathSync(execPath));
  assert.equal(updated.projectId, original.projectId);
  const latest = await phase(updated.page, 'not-available');
  assert.equal(latest.currentVersion, target);
  execFileSync('codesign', ['--verify', '--deep', '--strict', installed]);
  writeFileSync(stop, '');
  await until(() => updated.page.isClosed(), 'new application to close');
  // Closing the window precedes Chromium flushing its caches to disk.
  await until(() => {
    try { process.kill(updated.pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') return true;
      throw error;
    }
  }, 'new application process to exit');
  passed = true;
  console.log('PASS', source, '→', target, 'signed update installed, same project after relaunch');
} finally {
  server.close();
  if (passed) {
    rmSync(work, { recursive: true, force: true });
    // Native Sparkle can use the system cache even with an isolated HOME.
    rmSync(join(homedir(), 'Library/Caches', appId), { recursive: true, force: true });
    // Clear the unique test domain through cfprefsd, then remove the empty plist.
    spawnSync('/usr/bin/defaults', ['delete', appId], { stdio: 'ignore' });
    rmSync(join(homedir(), 'Library/Preferences', appId + '.plist'), { force: true });
  } else writeFileSync(stop, '');
}
