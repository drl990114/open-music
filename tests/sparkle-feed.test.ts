import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { sparkleFeedName, validateSparklePublicKey, verifySparkleFeed, writeSparkleFeed } from '../scripts/sparkle-feed.mjs';

const rootPaths: string[] = [];
afterEach(async () => { for (const path of rootPaths.splice(0)) await rm(path, { recursive: true, force: true }); });

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const encoded = {
    publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
  return { publicKey, privateKey, encoded };
}

async function fixture(arch = 'arm64') {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-sparkle-'));
  rootPaths.push(root);
  const keys = keyPair();
  const opts = {
    arch, tag: 'v1.2.3', repository: 'example/releases', ...keys.encoded,
    releaseNotes: '- 音乐 🎸 & <test>\n- ]]> <enclosure url="bad"/>',
    archivePath: join(root, `OpenMusic-1.2.3-mac-${arch}.zip`), outputPath: join(root, sparkleFeedName(arch)),
  };
  await writeFile(opts.archivePath, 'release bytes');
  return { opts, keys };
}

it.each(['arm64', 'x64'])('signs the actual %s archive and the exact UTF-8 appcast separately', async arch => {
  const { opts, keys } = await fixture(arch);
  expect(sparkleFeedName(arch)).toBe(`appcast-${arch}.xml`);
  await writeSparkleFeed(opts);
  await verifySparkleFeed(opts);
  const xml = await readFile(opts.outputPath, 'utf8');
  expect(xml).toContain('<sparkle:version>1.2.3</sparkle:version>');
  expect(xml).toContain('<sparkle:shortVersionString>1.2.3</sparkle:shortVersionString>');
  expect(xml).toContain('<sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion>');
  expect(xml).toContain('音乐 🎸 &amp; &lt;test&gt;\n- ]]&gt; &lt;enclosure');
  expect(xml.match(/<enclosure /g)).toHaveLength(1);
  expect(xml).toContain(`url="https://github.com/example/releases/releases/download/v1.2.3/OpenMusic-1.2.3-mac-${arch}.zip" length="13"`);
  const zipSignature = /sparkle:edSignature="([^"]+)"/.exec(xml)![1];
  const [, content, signature, length] = /^([\s\S]+)<!-- sparkle-signatures:\nedSignature: (.+)\nlength: (\d+)\n-->\n$/.exec(xml)!;
  expect(Number(length)).toBe(Buffer.byteLength(content));
  expect(verify(null, await readFile(opts.archivePath), keys.publicKey, Buffer.from(zipSignature, 'base64'))).toBe(true);
  expect(verify(null, Buffer.from(content), keys.publicKey, Buffer.from(signature, 'base64'))).toBe(true);
});

it('rejects changes to archive bytes, feed metadata, signing identity or expected release', async () => {
  const { opts } = await fixture();
  await writeSparkleFeed(opts);
  const xml = await readFile(opts.outputPath, 'utf8');
  for (const change of [{ publicKey: keyPair().encoded.publicKey }, { repository: 'other/owner' }, { releaseNotes: 'different' }])
    await expect(verifySparkleFeed({ ...opts, ...change })).rejects.toThrow('Sparkle');
  for (const changed of [xml.replace('github.com', 'mirror.com'), xml.replace('1.2.3', '1.2.4'), xml.split('<!--')[0], xml + ' ']) {
    await writeFile(opts.outputPath, changed);
    await expect(verifySparkleFeed(opts)).rejects.toThrow('Sparkle');
  }
  await writeFile(opts.outputPath, xml);
  await writeFile(opts.archivePath, 'changed bytes');
  await expect(verifySparkleFeed(opts)).rejects.toThrow('Sparkle');
});

it('requires a matching keypair, a stable version, and the right architecture', async () => {
  const { opts } = await fixture();
  expect(validateSparklePublicKey(opts.publicKey)).toBe(opts.publicKey);
  for (const invalid of [undefined, '', 'xyz', opts.publicKey + '\n', Buffer.alloc(31).toString('base64')])
    expect(() => validateSparklePublicKey(invalid)).toThrow('public key');
  await expect(writeSparkleFeed({ ...opts, privateKey: 'invalid' })).rejects.toThrow('PKCS#8');
  await expect(writeSparkleFeed({ ...opts, publicKey: keyPair().encoded.publicKey })).rejects.toThrow('does not match');
  await expect(writeSparkleFeed({ ...opts, tag: 'v1.2.3-rc.1' })).rejects.toThrow('stable');
  await expect(writeSparkleFeed({ ...opts, arch: 'ia32' })).rejects.toThrow('architecture');
  await expect(writeSparkleFeed({ ...opts, arch: 'x64' })).rejects.toThrow('archive name');
  await expect(writeSparkleFeed({ ...opts, repository: 'example/..' })).rejects.toThrow('repository');
  expect(existsSync(opts.outputPath)).toBe(false);
});

it('only permits the local test server as an alternate download origin', async () => {
  const { opts } = await fixture();
  for (const downloadBaseUrl of ['http://example.com/', 'https://github.com/', 'http://127.0.0.1:99999/', 'http://127.0.0.1:9876/@example.com/'])
    await expect(writeSparkleFeed({ ...opts, downloadBaseUrl })).rejects.toThrow('loopback');
  const local = { ...opts, downloadBaseUrl: 'http://127.0.0.1:8765/' };
  await writeSparkleFeed(local);
  await verifySparkleFeed(local);
  await expect(verifySparkleFeed(opts)).rejects.toThrow('Sparkle');
  expect(await readFile(opts.outputPath, 'utf8')).toContain('http://127.0.0.1:8765/OpenMusic-1.2.3-mac-arm64.zip');
});

// The macOS bridge rebuild extracts Sparkle's native tools. Keep other runners independent of Xcode.
const signUpdate = join(import.meta.dirname, '../node_modules/electron-sparkle-updater/native/vendor/bin/sign_update');
it.runIf(process.platform === 'darwin' && existsSync(signUpdate))('interoperates with Sparkle sign_update without using the Keychain', async () => {
  const { opts, keys } = await fixture();
  await writeSparkleFeed(opts);
  const xml = await readFile(opts.outputPath, 'utf8');
  const signature = /sparkle:edSignature="([^"]+)"/.exec(xml)![1];
  const input = Buffer.from(keys.privateKey.export({ format: 'jwk' }).d!, 'base64url').toString('base64') + '\n';
  const check = (...args: string[]) => spawnSync(signUpdate, ['--verify', '--ed-key-file', '-', ...args], { input }).status;
  expect(check(opts.outputPath)).toBe(0);
  expect(check(opts.archivePath, signature)).toBe(0);
  await writeFile(opts.outputPath, xml.replace('1.2.3', '1.2.5'));
  await writeFile(opts.archivePath, 'altered bytes');
  expect(check(opts.outputPath)).toBe(1);
  expect(check(opts.archivePath, signature)).toBe(1);
});
