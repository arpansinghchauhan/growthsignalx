import path from 'node:path';
import type { NextConfig } from 'next';
import { readWebConfig } from './lib/config';

const repoRoot = path.join(__dirname, '../..');
const { adminHost, apiBaseUrl } = readWebConfig();

const nextConfig: NextConfig = {
  outputFileTracingRoot: repoRoot,
  // Development only: the Playwright admin tests open the site as 127.0.0.1 (the ADMIN_HOST).
  allowedDevOrigins: ['127.0.0.1'],
  turbopack: { root: repoRoot },
  // Stop `next dev` from writing agent instruction files (AGENTS.md) into the repository.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // An intake upload passes through the proxy: up to 10 files of 20 MB (Feature005 §4).
    proxyClientMaxBodySize: '205mb',
  },
  // The admin pages call the API on their own origin so the refresh cookie (path /api/v1/auth)
  // stays first-party. Next compares the host without its port, so the port is dropped here. Only the admin host: public hosts never reach the API through here.
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        has: [
          {
            type: 'host',
            value: adminHost.split(':')[0]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') ?? adminHost,
          },
        ],
        destination: `${apiBaseUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
