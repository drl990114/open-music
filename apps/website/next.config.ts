import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  agentRules: false,
  transpilePackages: ['@openmusic/ui'],
  poweredByHeader: false,
};

export default nextConfig;
