# Production readiness checklist

## Repository review

PRs #8 through #12 are open and each verified head passed CI. Phase 8 is stacked on the reviewed Phase 7 commit. Follow the approved consolidation order in [DEPLOYMENT.md](DEPLOYMENT.md).

| Priority | Finding | Phase 8 disposition |
| --- | --- | --- |
| High | Classic sessions relied on a process-local map at every authenticated or guest start. | Persist authoritative Classic sessions and replay-safe completion in PostgreSQL on configured deployments. Keep bounded local guest play in offline development. |
| High | Some authentication routes used only per-process throttling. | Add shared database rate enforcement to sensitive entry points. Keep existing room, queue, timer and reward protections. |
| High | Direct anonymous Data API reads could expose public profile fields outside the private beta. | Scope profile projection through the server and remove anonymous database read access. |
| High | Email link GET could consume Auth tokens and alter a browser session. | Stage email confirmation in a short-lived cookie and require an explicit same-origin POST. |
| High | The application had no private beta boundary, safe pause control, or deployment gate. | Add owner-managed invitations, isolated cookie sessions, maintenance mode, feature controls, and manual deployments. |
| Medium | The app CSP and policy headers were missing. | Add per-response script nonces, framing restrictions, HTTPS transport policy, and private caching rules. Inline presentation styles remain compatible with existing UI. |
| Medium | Room recovery and queue freshness create traffic even without new answers. | Retain database recovery and measure staged latency. Capacity needs real polling and Realtime verification. |
| Medium | Browser and migration checks stopped at the local application boundary. | Add native PostgreSQL, browser, dependency, Gitleaks, and client-build verification to CI. Complete hosted checks below. |
| Medium | Provider Auth can admit direct signups independent of the app gate. | Require provider signup configuration and abuse controls before hosted invitation-only testing. |
| Low | Dependency review found only major-version updates outside current declared ranges. | Use audited lockfile and migration-specific upgrades. |

## Before inviting players

- [ ] Owner approves an isolated hosted staging deployment and supplies scoped access or a deployment URL.
- [ ] Apply and verify migrations against the intended staging project and test restore independently.
- [ ] Confirm strict RLS, provider signup scope, rate controls, callback URLs, email delivery and session expiry.
- [ ] Verify invite issuance, redemption, revocation, registration switch, admin authorization and maintenance mode.
- [ ] Use real isolated users for registration, reset, login, logout, export and deletion.
- [ ] Play guest and verified Classic plus Private, Casual, Ranked, Enhanced and Daily through normal entry points.
- [ ] Verify Realtime and polling recovery across isolated browsers, including Enhanced effects.
- [ ] Check rankings, privacy, achievements, missions, season rewards and cosmetics on hosted staging. Use a disposable staged season separate from The First Bloom when testing rewards.
- [ ] Measure mobile LCP, INP and CLS under representative conditions. Targets are 2.5 s, 200 ms and 0.1, respectively. Use realistic devices and traffic before setting a public capacity claim.
- [ ] Agree on invitation count and observe latency, Realtime, database compute, connection and Auth quotas. Verify resource limits with the actual staging project.
- [ ] Owner reviews privacy, terms, attribution and selected provider plans.
- [ ] Owner explicitly approves public launch and separately approves the first season schedule.

See [DEPLOYMENT.md](DEPLOYMENT.md), [BETA_TESTING.md](BETA_TESTING.md), and [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md).

## Local evidence

Native PostgreSQL 17.12 verified an empty installation and the upgrade path from each of the 12 preceding migration checkpoints through migration 013. The checks compare schemas, test rollback and retry, preserve representative player data, and verify publication membership and access. Publication metadata is separate from hosted WebSocket delivery.

| Concurrent synthetic players | Successful RPCs | p50 | p95 | p99 | Seated / queued |
| ---: | ---: | ---: | ---: | ---: | --- |
| 10 | 330 / 330 | 13.43 ms | 55.39 ms | 125.67 ms | 10 / 0 |
| 25 | 795 / 795 | 19.39 ms | 96.06 ms | 242.27 ms | 24 / 1 |
| 50 | 1,590 / 1,590 | 27.54 ms | 101.95 ms | 343.79 ms | 48 / 2 |
| 100 | 3,300 / 3,300 | 85.26 ms | 218.36 ms | 792.16 ms | 100 / 0 |

The benchmark used a loopback PostgreSQL server, 2,000 seeded leaderboard profiles, up to 24 pooled database connections, and accelerated seven-round fixtures. At 100 simulated players, final synchronization p95 reached 1,194.88 ms and 23 sessions were observed waiting on advisory locks. The 100-player scenario peaked at 24 active database connections and 260.72 MiB of PostgreSQL process anonymous RSS, excluding shared buffers. It settled 17 matches at 13.99 settlements/s during the accelerated settlement window. These results apply to database operations. They exclude hosted HTTPS, Auth, Realtime, and browser traffic. Start hosted verification with the 10-player scenario. Hosted capacity, compute requirements, provider quotas, and cold-start impact need measurement on the selected project.

The Phase 7 production artifact measured 620 ms median LCP, 0.03 median CLS, and 232,513 compressed JavaScript bytes requested on the guest homepage in five local browser runs with Pixel 7 emulation, 4× CPU throttling, 1.5 Mbps downstream, and 100 ms emulated latency. Field Core Web Vitals and INP are still unverified. No public capacity or performance guarantee is inferred.

The Phase 8 production artifact measured 780 ms median LCP, 0.03 median CLS, 232,724 compressed homepage JavaScript bytes, and 101.4 ms median document TTFB under the same local conditions. All 27 browser JavaScript chunks totaled 445,507 gzip bytes across all routes. These are local lab comparisons, with request-specific CSP enabled in Phase 8. INP and hosted traffic remain open measurements.

The local enabled-beta browser smoke exercised proxy denial, invite redemption, cookie persistence, single-use rejection, feedback persistence, and revocation against a disposable PostgreSQL WASM fixture. It did not contact hosted Auth, Realtime, or Vercel.

## Phase 9 launch checks

- [ ] Have the owner approve stack consolidation, provide protected Supabase and Vercel staging projects, and review fan-project attribution and legal copy.
- [ ] Apply 01400, 01450, 01500 and 01600 after the Phase 8 migrations. Keep The First Bloom unscheduled.
- [ ] Check invitation gating and no-index controls. Test approved previews through the exact staging origin with real Auth email, Realtime and disconnected recovery.
- [ ] Have authorized staff exercise question and feedback review, configure independent publication review, and verify that in-progress matches survive a question retirement.
- [ ] Collect qualifying Ranked samples before scheduling empirical rarity publication. Review score shifts and Enhanced ability usage with hosted beta evidence.
- [ ] Verify device and browser coverage, field Core Web Vitals and hosting capacity during authorized staged testing.

Phase 9 native PostgreSQL 17.12 verification used logical WAL and covered a fresh install and 16 upgrade starting points. The tests check schema and privilege convergence, rollback and retry, preservation of prior records, concurrent Classic settlement, and both race orders between rarity snapshot publication and a match start.

| Local mobile homepage metric | Phase 8 | Phase 9 |
| --- | ---: | ---: |
| Median LCP | 792 ms | 624 ms |
| Median CLS | 0.03 | 0.03 |
| Compressed JavaScript requested | 232,724 bytes | 244,863 bytes |
| Median document TTFB | 101.6 ms | 101.7 ms |

The two production builds were compared under the same five-sample Chromium 158 profile with Pixel 7 emulation, 4× CPU throttling, 1.5 Mbps downstream, and 100 ms network latency. The Phase 9 homepage requested 12,139 more compressed JavaScript bytes. Hosted measurements and field INP remain pending.
