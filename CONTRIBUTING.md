# Contributing to Buzzillion

Use Node.js 22.12 or later. CI uses Node.js 24.

```sh
npm ci
npm run dev
```

Branch from `main`. Keep changes focused and include a concise pull request summary with verification results. Use the issue forms for bugs and feature requests and follow [SECURITY.md](SECURITY.md) for vulnerabilities.

```sh
npm run lint
npm run typecheck
npm test
npm run wiki:validate
npm run build
npx playwright install chromium
npm run test:e2e
```

The default setup covers guest play. See [README.md](README.md#configure-supabase) for account development. Add a new timestamped migration for database changes. Test both RLS and guest behavior for account changes. Keep answer data and credentials server-side.

For question changes, update the reviewed facts, retain source and coverage evidence, and regenerate the snapshot using the commands in the README. Avoid committing wiki caches, browser artifacts or personal data. Include screenshots for visible UI changes.
