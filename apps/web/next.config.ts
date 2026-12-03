import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * The browser only talks to the Next.js origin: `/api/v1/*` is proxied server-side to the
 * Express API, so the HttpOnly refresh cookie stays first-party and no CORS is needed.
 * Socket.IO connects directly to the API (NEXT_PUBLIC_SOCKET_URL) with the access token.
 */
const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  // Monorepo: trace dependencies from the repository root (standalone server at apps/web/server.js).
  outputFileTracingRoot: path.join(__dirname, '../../'),
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiInternalUrl}/api/v1/:path*` }];
  },
  async redirects() {
    return [{ source: '/', destination: '/dashboard', permanent: false }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
};

export default nextConfig;
