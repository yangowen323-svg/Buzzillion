# Buzzillion Solo Edition

This separate GitHub Pages build uses the unchanged Phase 9 release of 500 questions. A seven-round Classic game shares question and score normalization with Buzzillion. Ten-round Enhanced solo uses the Phase 9 provisional balance for energy, cooldowns, streaks, and all six abilities. Players can read reveals and use final Conversion at their own pace. Approved public facts and the complete answer bank are visible in browser files. Scores are unverified.

Local progression is stored under `buzzillion:standalone:v1`. A completed match earns 20 XP plus one XP per ten points. Each 100 XP raises the local level. Best scores and recent matches are separate from hosted progression. This edition has no API, account, multiplayer, matchmaking, leaderboard, official Daily Challenge, seasons, missions, or online inventory.

## Build and publish

```sh
npm ci
npm run build:standalone
npm run test:standalone
```

The generated `dist/standalone/` directory is the complete deployable artifact. Test against any HTTPS deployment by setting `BUZZILLION_STATIC_URL` to the website URL with a trailing slash. The main Next.js build, database migrations, and hosted game use their existing routes and workflows.

The [Pages workflow](../.github/workflows/pages.yml) builds, tests, and deploys this directory on pushes to `standalone/github-pages`. The repository owner enables **GitHub Actions** under **Settings → Pages** and, if required, authorizes this branch for the `github-pages` environment. GitHub Pages from a private repository requires an eligible GitHub plan. The site audience depends on Pages settings and is independent of the source repository’s privacy. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Attribution review

The build checks the SHA-256 of the approved release and publishes Buzzillion-authored question wording, factual answer names and aliases, score weights, and source links. It strips the source snapshot’s review metadata and includes no source images, editorial prose, or quest dialogue. Each reveal links its primary fact source. The credits page includes all cited articles and publishers, the fan-project disclaimer, the Fandom license policy, and the CC BY-SA 3.0 link. The build also bundles the license notices for React, React DOM, Scheduler, and Zod. [Question source audit](../docs/question-expansion.md) · [Fandom licensing](https://www.fandom.com/licensing) · [BSSMeta terms](https://bssmeta.org/terms) · [Bloxodes disclaimer](https://bloxodes.com/disclaimer)
