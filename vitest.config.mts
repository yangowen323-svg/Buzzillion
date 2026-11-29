import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    maxWorkers: 3, // Each database suite initializes its own PostgreSQL WASM instance.
    hookTimeout: 30_000, // Database fixtures apply the complete migration stack.
  },
});
