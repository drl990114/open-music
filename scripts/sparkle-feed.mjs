import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

export function sparkleFeedName(arch) {
  if (arch !== 'arm64' && arch !== 'x64') throw new Error('Unsupported Sparkle architecture.');
  return `appcast-${arch}.xml`;
}

export function validateSparklePublicKey(publicKey) {
  const raw = typeof publicKey === 'string' ? Buffer.from(publicKey, 'base64') : undefined;
  if (raw?.length !== 32 || raw.toString('base64') !== publicKey)
    throw new Error('Sparkle public key must be 32 bytes in standard base64.');
  return publicKey;
}

function verificationKey(publicKey) {
  const x = Buffer.from(validateSparklePublicKey(publicKey), 'base64').toString('base64url');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

function signingKey({ privateKey, publicKey }) {
  const expected = verificationKey(publicKey);
  let key;
  try {
    const bytes = Buffer.from(privateKey, 'base64');
    if (bytes.toString('base64') === privateKey) key = createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' });
  } catch {
    // Never include key material or decoder diagnostics in the release job log.
  }
  if (key?.asymmetricKeyType !== 'ed25519') throw new Error('Sparkle private key must be base64 PKCS#8 Ed25519.');
  if (!expected.equals(createPublicKey(key))) throw new Error('Sparkle signing key does not match the public key.');
  return key;
}

function archiveUrl({ tag, arch, repository, archivePath, downloadBaseUrl }) {
  sparkleFeedName(arch);
  if (typeof tag !== 'string' || !/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(tag))
    throw new Error('Sparkle feeds require a stable vX.Y.Z tag.');
  if (typeof repository !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)
      || ['.', '..'].includes(repository.split('/')[1])) throw new Error('Invalid Sparkle release repository.');
  const name = `OpenMusic-${tag.slice(1)}-mac-${arch}.zip`;
  if (basename(archivePath) !== name) throw new Error('Unexpected Sparkle archive name.');
  if (downloadBaseUrl === undefined) return `https://github.com/${repository}/releases/download/${tag}/${name}`;
  // Only the isolated local upgrade test may substitute a loopback download server.
  const port = typeof downloadBaseUrl === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/$/.exec(downloadBaseUrl)?.[1];
  if (!port || Number(port) > 65535) throw new Error('Sparkle test downloads must use a loopback port.');
  return downloadBaseUrl + name;
}

function xmlText(text) {
  if (typeof text !== 'string' || !text.trim() || /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text))
    throw new Error('Sparkle release notes must contain valid XML text.');
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function feedBytes({ tag, releaseNotes }, url, length, signature) {
  const version = tag.slice(1);
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>OpenMusic</title>
    <item>
      <title>OpenMusic ${version}</title>
      <sparkle:version>${version}</sparkle:version>
      <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion>
      <description sparkle:format="plain-text">${xmlText(releaseNotes)}</description>
      <enclosure url="${url}" length="${length}" type="application/octet-stream" sparkle:edSignature="${signature}"/>
    </item>
  </channel>
</rss>
`);
}

// Sparkle's sign_update signs the complete ZIP, then the exact UTF-8 feed bytes.
// The trailing signature block is outside the signed content (common_cli/Signing.swift).
function signedFeed(content, signature) {
  return Buffer.concat([content, Buffer.from(`<!-- sparkle-signatures:\nedSignature: ${signature}\nlength: ${content.length}\n-->\n`)]);
}

async function readAsset(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || !stat.size) throw new Error('Expected a non-empty regular Sparkle asset.');
  return readFile(path);
}

export async function writeSparkleFeed(options) {
  const url = archiveUrl(options);
  const key = signingKey(options);
  const archive = await readAsset(options.archivePath);
  const content = feedBytes(options, url, archive.length, sign(null, archive, key).toString('base64'));
  const feed = signedFeed(content, sign(null, content, key).toString('base64'));
  await writeFile(options.outputPath, feed, { flag: 'wx' });
}

export async function verifySparkleFeed(options) {
  const url = archiveUrl(options);
  const key = verificationKey(options.publicKey);
  const feed = await readAsset(options.outputPath);
  const xml = feed.toString('utf8');
  const zipSignature = /sparkle:edSignature="([A-Za-z0-9+/]{86}==)"/.exec(xml)?.[1];
  const feedSignature = /\nedSignature: ([A-Za-z0-9+/]{86}==)\n/.exec(xml)?.[1];
  if (!zipSignature || !feedSignature) throw new Error('Missing Sparkle signature.');
  const archive = await readAsset(options.archivePath);
  const content = feedBytes(options, url, archive.length, zipSignature);
  // Reconstruct the entire expected feed so another validly signed version, URL,
  // architecture or release note cannot be substituted for the release being published.
  if (!feed.equals(signedFeed(content, feedSignature))
      || !verify(null, content, key, Buffer.from(feedSignature, 'base64'))
      || !verify(null, archive, key, Buffer.from(zipSignature, 'base64')))
    throw new Error('Sparkle feed or archive does not match the signed release.');
}
