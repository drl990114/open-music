import { sparkleBuilderConfig } from 'electron-sparkle-updater/builder';
import { sparkleFeedName, validateSparklePublicKey } from './sparkle-feed.mjs';

// Keep electron-builder's ZIP, blockmaps and latest-mac.yml for existing clients.
// Only the bridge binary and framework belong in the app, not node-gyp or the SDK.
export function applySparkleConfig(config, { publicKey, arch, repository }) {
  validateSparklePublicKey(publicKey);
  const feedUrl = `https://github.com/${repository}/releases/latest/download/${sparkleFeedName(arch)}`;
  const options = sparkleBuilderConfig({
    feedUrl, publicEdKey: publicKey, localizations: ['en', 'zh_CN'], deltaHistory: 0,
  });
  const bridge = 'node_modules/electron-sparkle-updater/native/build/Release/sparkle_bridge.node';
  config.extraFiles = [...(config.extraFiles ?? []), ...options.extraFiles];
  config.extraResources = [
    ...(config.extraResources ?? []),
    { from: bridge, to: `app.asar.unpacked/${bridge}` },
    { from: 'node_modules/electron-sparkle-updater/native/patches/LICENSE-Sparkle', to: 'LICENSE-Sparkle' },
  ];
  config.mac.bundleVersion = config.buildVersion;
  config.mac.extendInfo = {
    ...config.mac.extendInfo, ...options.mac.extendInfo,
    // OpenMusic schedules checks. Verify the feed and ZIP before extraction.
    SUEnableAutomaticChecks: false, SUVerifyUpdateBeforeExtraction: true, SURequireSignedFeed: true,
  };
  config.extraMetadata.openMusicUpdates.sparkleFeed = feedUrl;
}
