import path from 'node:path';
import type { NextConfig } from 'next';

const repoRoot = path.join(__dirname, '../..');

const nextConfig: NextConfig = {
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // Stop `next dev` from writing agent instruction files (AGENTS.md) into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
