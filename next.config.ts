import type { NextConfig } from 'next';

const config: NextConfig = {
  outputFileTracingIncludes: { '/api/classic': ['./data/wiki/questions.v1.json'], '/api/multiplayer': ['./data/wiki/questions.v1.json'], '/api/matchmaking': ['./data/wiki/questions.v1.json'] },
};
export default config;
