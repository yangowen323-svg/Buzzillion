import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: Object.fromEntries(
    ['classic', 'multiplayer', 'matchmaking', 'daily', 'admin/season']
      .map(route => ['/api/' + route, ['./data/wiki/questions.v1.json']]),
  ),
};
export default config;
