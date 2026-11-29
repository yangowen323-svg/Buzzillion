import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: Object.fromEntries(
    ['classic', 'multiplayer', 'matchmaking', 'daily', 'admin/season', 'admin/questions']
      .map(route => ['/api/' + route, ['./data/wiki/questions.v1.json', './data/wiki/questions.v2.json', './data/wiki/release.v2.json']]),
  ),
};
export default config;
