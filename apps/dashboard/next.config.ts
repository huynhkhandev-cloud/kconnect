import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@kconnect/shared'],
  experimental: {
    agentFeedback: true,
  },
  // The authenticated and sign-in layouts require a fresh CSP nonce per request.
  cacheComponents: false,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
