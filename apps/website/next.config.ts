import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  agentRules: false,
  transpilePackages: ['@openmusic/ui'],
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/audio/night-drive-:take(original|candidate)-loop.flac',
      headers: [{ key: 'Content-Type', value: 'audio/flac' }],
    }, {
      source: '/works/:slug(stairwell-dust|watertower-last-train)-score-:part(band|bass|melody).flac',
      headers: [{ key: 'Content-Type', value: 'audio/flac' }],
    }];
  },
};

export default nextConfig;
