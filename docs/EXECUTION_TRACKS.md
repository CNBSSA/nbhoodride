# PG Ride — Execution Tracks

**How the master plan is split for autonomous vs human-gated work.**

| Document | Role |
|----------|------|
| [`MASTER_PLAN.md`](MASTER_PLAN.md) | What to build (Part I = today, Part II = vision) |
| **This file** | Who executes what, and the audit workflow |
| [`TRACK_B_CREDENTIALS.md`](TRACK_B_CREDENTIALS.md) | **All keys/APIs/decisions needed from you** |

---

## Two tracks

### Track A — Autonomous (agent executes without you)

Work the agent can complete end-to-end: code, migrations, tests, docs, env-**gated** wiring (you add Railway variables when ready).

> **Autonomous directive rule:** When the user says "go autonomously" or similar, that directive is **contingent on this workflow and audits section** — not a bypass of it. The agent proceeds without permission prompts for Track A work but must still run all audits below and only ask the user for Track B decisions it cannot make from docs/code.

**Workflow per engagement:**

1. **Pre-planning audit (baseline)** — `npm run check`, `npm test`, read backlog / Appendix A / phase table; confirm Track A scope; map tasks to files
2. **Pre-implementation audit** — branch, scope diff, migration/live-table risk check; confirm no business decision required
3. **Implement + commit + push + PR**
4. **Post-implementation impact assessment** — re-run gates; verify no regressions; document Track B vars still needed; update engagement log

### Track B — Gated (requires you)

Decisions, credentials, or approvals only you can provide. Agent prepares; you flip the switch.

---

## Track A — Autonomous scope (from MASTER_PLAN)

### Phase A — Foundation (A1–A8) — merged [#38](https://github.com/CNBSSA/nbhoodride/pull/38)

| ID | Deliverable | Env vars needed later |
|----|-------------|------------------------|
| A1 | GCS object storage (`objectStorage.ts`) | `GCS_BUCKET_NAME` |
| A2 | WebSocket `driver_location` payload alignment | None |
| A3 | `agent_audit_log` table + logging on dispatch | None |
| A4 | Canned ride quick-messages (API + UI) | None |
| A5 | Safety detect → `platform_insights` wiring | None |
| A6 | `.env.example` documenting Track B vars | None |
| A7 | Tests for WS payload + quick messages | None |
| A8 | MASTER_PLAN / doc hygiene | None |

### Phase A — Continued (A9–A11) — [#39](https://github.com/CNBSSA/nbhoodride/pull/39)

| ID | Deliverable | Notes |
|----|-------------|-------|
| A9 | RAG / pgvector for AI assistant | `knowledge_chunks` + hash embeddings; reindex route |
| A10 | In-app notification inbox | Bell UI; push when VAPID set |
| A11 | FAQ from real chat excerpts | Anonymized `chat_messages` prompt |

### Part II — Phase B — Delegative UI — merged [#40](https://github.com/CNBSSA/nbhoodride/pull/40)

| ID | Deliverable | Notes |
|----|-------------|-------|
| B1 | `RideSurface` GenUI renderer + schema | Whitelisted component tree |
| B2 | Orchestrator intent parsing | `POST /api/mobility/intent` |
| B3 | Home screen intent card | Rider dashboard idle state |
| B4 | "Same as last time" ride template | From last completed ride |
| B5 | Autonomy Dial user setting | `user_autonomy_settings` |
| B6 | Voice booking lane | Web Speech API (browser) |
| B7 | Guardian Mode v1 | Tracking share links |

### Part II — Phase C — Trust Graph — merged [#41](https://github.com/CNBSSA/nbhoodride/pull/41)

| ID | Deliverable | Notes |
|----|-------------|-------|
| C1 | `trust_edges` + Trust Score | `shared/trustScore.ts` |
| C2 | Trust-weighted dispatch | `findBestDriver` + audit metadata |
| C3 | Favorite drivers + separation filter | Profile `TrustPreferences` |
| C4 | Community referral chains | `community_referrals` API |
| C5 | Community anchors (seeded) | PG County churches, Metro, campuses |
| C6 | Explainable match cards | `ExplainableMatchCard` on rider dashboard |

### Part II — Phase D — Predictive Co-op — merged [#42](https://github.com/CNBSSA/nbhoodride/pull/42)

| ID | Deliverable | Notes |
|----|-------------|-------|
| D1 | Demand forecast worker + heatmap v2 | `demand_forecasts` + merged heatmap API |
| D2 | Driver Earnings Coach | `EarningsCoachCard` on driver insights |
| D3 | Supply positioning nudges | Push to offline drivers at peak hours |
| D4 | Pricing Fairness Agent | `community_bonus_pool` — no surge |
| D5 | Ownership Agent projections | Driver ownership dashboard |
| D6 | Scheduled ride auto-rebook | `recurring_ride_schedules` + prompts |
| D7 | Safety anomaly layer | Route deviation on live GPS |

### Part II — Phase E — Autonomous Operations — merged [#47](https://github.com/CNBSSA/nbhoodride/pull/47)

| ID | Deliverable | Notes |
|----|-------------|-------|
| E1 | Support Agent auto-resolve ≤$25 | `supportPolicy` + dispute hook |
| E2 | Compliance Agent | W-9 / doc expiry scan; `TAX_COMPLIANCE_PATH` |
| E3 | Admin approve-and-apply | `agent_action_proposals` + Agents tab |
| E4 | SMS booking + tracking | `POST /api/sms/inbound` (Twilio gated) |
| E5 | PWA lock screen widgets | SW badge + manifest widgets |
| E6 | Calm Ride mode | `user_ride_preferences` + Profile toggle |
| E7 | Multi-language | en / es / fr via `shared/i18n` |

### Part II — Phase F — Research — merged [#49](https://github.com/CNBSSA/nbhoodride/pull/49)

| ID | Deliverable | Notes |
|----|-------------|-------|
| F1 | L4 readiness logging | `l4_readiness_events` + waypoint quality on GPS track |
| F2 | Certificate provenance | SHA-256 off-chain hash; optional on-chain later |
| F3 | Transit integration | `transit_feed_cache` + `/api/transit/alerts`; `WMATA_API_KEY` |
| F4 | EV green bonus | `vehicles.is_ev` + community bonus pool allocation |

### Backlog — Lost & Found — merged [#52](https://github.com/CNBSSA/nbhoodride/pull/52)

| ID | Deliverable | Notes |
|----|-------------|-------|
| LF1 | Lost item reports | `lost_found_reports` + rider modal |
| LF2 | Driver response flow | Has item / returned / not in car |
| LF3 | Support agent notifications | Driver + rider in-app alerts |
| LF4 | Admin mediation panel | Lost & Found tab |

### Part II — Later autonomous lanes

| Phase | Agent can build | You provide later |
|-------|-----------------|-------------------|
| G+ | TBD per MASTER_PLAN backlog | Board / partnership decisions |

---

## Track B — Gated scope (you required)

### Credentials (Railway → Variables)

| Variable | Purpose | When |
|----------|---------|------|
| `DATABASE_URL` | Neon PostgreSQL | Before any deploy |
| `SESSION_SECRET` | Session signing | Before deploy |
| `STRIPE_SECRET_KEY` / `VITE_STRIPE_PUBLIC_KEY` | Payments | Before card/top-up live |
| `ANTHROPIC_API_KEY` | AI assistant + orchestrator | Before AI live |
| `GCS_BUCKET_NAME` + GCS credentials | Driver documents | Before doc uploads live |
| `VAPID_*` / `VITE_VAPID_PUBLIC_KEY` | Push notifications | Before push live |
| `TWILIO_*` | SOS SMS | Optional |
| `SUPER_ADMIN_SETUP_TOKEN` | Bootstrap super admin | Once, at setup |

### Business decisions

| Item | Decision needed |
|------|-----------------|
| AH-060 tax compliance | Path A vs B vs C — MASTER_PLAN §15 |
| Profit declarations | Board sign-off on amounts |
| Admin approvals | User/driver approval in production |
| Marketing launch | Channels, events, spend |
| PR merge / deploy | Approve merge to `main` + Railway deploy |

---

## Engagement log

| Date | Engagement | Track | PR | Post-audit |
|------|------------|-------|-----|------------|
| 2026-06-30 | Phase A foundation (A1–A8) | A | [#38](https://github.com/CNBSSA/nbhoodride/pull/38) | Pass — merged |
| 2026-06-30 | Phase A continued (A9–A11) | A | [#39](https://github.com/CNBSSA/nbhoodride/pull/39) | Pass — conflict resolved vs #38 |
| 2026-06-30 | Phase B delegative UI (B1–B7) | A | [#40](https://github.com/CNBSSA/nbhoodride/pull/40) | Pass — see below |
| 2026-06-30 | Phase C trust graph (C1–C6) | A | [#41](https://github.com/CNBSSA/nbhoodride/pull/41) | Pass — see below |
| 2026-06-30 | Phase D predictive co-op (D1–D7) | A | [#42](https://github.com/CNBSSA/nbhoodride/pull/42) | Pass — see below |
| 2026-06-30 | Phase E autonomous ops (E1–E7) | A | [#47](https://github.com/CNBSSA/nbhoodride/pull/47) | Pass — see below |
| 2026-06-30 | Phase F research (F1–F4) | A | [#49](https://github.com/CNBSSA/nbhoodride/pull/49) | Pass — see below |
| 2026-07-01 | Lost & found workflow (LF1–LF4) | A | [#52](https://github.com/CNBSSA/nbhoodride/pull/52) | Pass — see below |
| 2026-07-01 | Ride for a friend + credentials (RFF1–RFF4) | A | [#54](https://github.com/CNBSSA/nbhoodride/pull/54) | Pass — see below |
| 2026-07-01 | Vehicle types, community routes, referral UI (VT/CR/REF) | A | [#56](https://github.com/CNBSSA/nbhoodride/pull/56) | Pass — see below |
| 2026-07-01 | Referral wallet credits + Driver Pro tiers (REF2/PRO1) | A | [#57](https://github.com/CNBSSA/nbhoodride/pull/57) | Pass — see below |
| 2026-07-01 | Mobility intent TTL purge + MASTER_PLAN sync (PRIV1) | A | [#58](https://github.com/CNBSSA/nbhoodride/pull/58) | Pass — see below |
| 2026-07-01 | Ride receipts polish (RCP1) | A | [#59](https://github.com/CNBSSA/nbhoodride/pull/59) | Pass — see below |
| 2026-07-02 | Free-text ride chat (CHAT1) | A | [#60](https://github.com/CNBSSA/nbhoodride/pull/60) | Pass — see below |

### Phase A9–A11 — Post-engagement audit

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 32+ tables, tsc clean |
| `npm test` | Pass — 18 tests |
| PR #39 conflict | Resolved — merged `main` (#38) with A9–A11; kept both `agent_audit_log` + `knowledge_chunks` + `in_app_notifications` |

### Phase B — Post-engagement audit (2026-06-30)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 38 tables, tsc clean |
| `npm test` | Pass — 25 tests |

**Delivered (B1–B7):** GenUI `RideSurface`, orchestrator + intent API, home intent card, ride templates, autonomy dial, voice input, guardian tracking links.

### Phase C — Post-engagement audit (2026-06-30)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 43 tables |
| `npm test` | Pass — 29 tests |

### Phase D — Post-engagement audit (2026-06-30)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 47 tables |
| `npm test` | Pass — 33 tests |

### Phase E — Post-engagement audit (2026-06-30)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 51 tables |
| `npm test` | Pass — 41 tests |

**Delivered (E1–E7):** Support auto-resolve, compliance agent, admin approve-and-apply, SMS adapter, PWA widgets, Calm Ride, i18n.

**App stores:** Phased plan — [APP_STORE_PLAN.md](./APP_STORE_PLAN.md) (web first). Build runbook: [APP_STORE_READINESS.md](./APP_STORE_READINESS.md).

**Daily ops audit:** [DAILY_AUDIT_AGENT_INVOKE.md](./DAILY_AUDIT_AGENT_INVOKE.md) · `.cursor/rules/daily-audit-agent.mdc` (auto) · `npm run audit:daily`  
**Git workflow:** Integrate on **`develop`**, audit **`develop`**, draft PRs to **`develop`**; promote to **`main`** after testing — [GIT_WORKFLOW.md](./GIT_WORKFLOW.md)

### Phase F — Post-engagement audit (2026-06-30)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 54 tables |
| `npm test` | Pass — 50 tests |

**Delivered (F1–F4):** L4 readiness logging, certificate SHA-256 provenance, transit feed cache + rider alerts, EV green bonus from community pool.

### Lost & Found — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 55 tables |
| `npm test` | Pass — 72 tests |

**Delivered (LF1–LF4):** Lost item reports, driver response flow, Support notifications, admin Lost & Found tab.

### Backlog — Ride for a friend — merged [#54](https://github.com/CNBSSA/nbhoodride/pull/54)

| ID | Deliverable | Notes |
|----|-------------|-------|
| RFF1 | Booker pays, passenger rides | `rides.booked_for_friend` + passenger fields |
| RFF2 | Rider booking UI | `RideForFriendFields` on confirm step |
| RFF3 | Driver visibility | Incoming + active ride passenger label |
| RFF4 | Track B credentials inventory | `docs/TRACK_B_CREDENTIALS.md` |

### Backlog — Vehicle types, community routes, referral UI

| ID | Deliverable | Notes |
|----|-------------|-------|
| VT1 | Vehicle type on fleet | `vehicles.vehicle_type` + driver profile picker |
| VT2 | Rider vehicle preference | `rides.requested_vehicle_type` + nearby-drivers filter |
| CR1 | Community route presets | `community_routes` + seeded PG corridors |
| CR2 | Rider quick-pick UI | `CommunityRoutesCard` on idle dashboard |
| REF1 | Referral program UI | `GET /api/trust/referrals/mine` + Profile card |

### Backlog — Referral credits + Driver Pro tiers

| ID | Deliverable | Notes |
|----|-------------|-------|
| REF2 | Referral PG Card payout | Atomic wallet credit on redeem (referrer + redeemer) |
| PRO1 | Driver Pro tiers | Computed badges; rider match cards + driver dashboard |

### Backlog — Privacy + doc hygiene

| ID | Deliverable | Notes |
|----|-------------|-------|
| PRIV1 | `mobility_intents` 90-day purge | Daily worker + admin route; PR #46 follow-up |

### Ride for a friend — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 55 tables |
| `npm test` | Pass — 74 tests |

**Delivered (RFF1–RFF4):** Friend booking, rider UI, driver passenger label, credentials inventory.

### Vehicle types, community routes, referral UI — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 56 tables |
| `npm test` | Pass — 81 tests |

**Delivered (VT1–REF1):** Vehicle type on fleet + rider picker, nearby-drivers filter, `community_routes` seeded corridors, idle quick-pick UI, referral Profile card + `GET /api/trust/referrals/mine`.

### Referral credits + Driver Pro tiers — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 56 tables |
| `npm test` | Pass — 99 tests |

**Delivered (REF2/PRO1):** Atomic PG Card credits on referral redeem, in-app notifications, Driver Pro tier badges on match cards and driver dashboard.

### Mobility intent TTL + MASTER_PLAN sync — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 56 tables |
| `npm test` | Pass — 101 tests |

**Delivered (PRIV1):** 90-day `mobility_intents` purge (daily 03:00 UTC + admin route), MASTER_PLAN status tables synced to merged PRs.

### Ride receipts polish — Post-implementation audit (2026-07-01)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 56 tables |
| `npm test` | Pass — 104 tests |

**Delivered (RCP1):** Shared receipt builder, itemized RideReceiptModal with download, history list enrichment + period filter.

### Free-text ride chat — Post-implementation audit (2026-07-02)

| Gate | Result |
|------|--------|
| `npm run check` | Pass — 57 tables |
| `npm test` | Pass — 111 tests |

**Delivered (CHAT1):** `ride_messages` table, GET/POST chat API, WS `ride_message` delivery, `RideChat` UI on rider/driver dashboards, quick messages persisted.

---

## How to read status

- **Code merged, env unset** → Track A done; flip Track B var when ready
- **Blocked on decision** → Track B; agent documents options only
- **Green `npm run check` + `npm test`** → Post-engagement audit pass for that PR

### WO #11155 Super Admin Setup CSRF — Post-implementation audit (2026-12-16)

| Gate | Result |
|------|--------|
| Exact base | `f7419f74` develop; main `1f2a12ee`; branch `wo-11155` only (no PR) |
| Reproduce | Proven: setup page POST lacked `X-CSRF-Token` → 403 `csrfFailed` |
| `npm test` | Pass — 691 (was 672; +19 CSRF/setup seam tests) |
| `npm run check` | tsc blocked locally: `@sentry/node` absent from node_modules (registry egress); pre-existing env gap, not introduced by this WO |
| Mutation REDs | 5/5 named FAILs then restored green (`scripts/wo-11155-mutations.mjs`) |
| Accounting | N/A — no pricing/ledger/posting; creation `virtualCardBalance` remains `"1000.00"`; trial balance / s86(4) LPFF untouched |
| Track B | Unchanged; no new env vars |

**Delivered:** Standalone `/admin/setup` reads `csrf_token` and sends `X-CSRF-Token`. Endpoint not exempted; setup-token / complexity / authLimiter / already-exists guards unchanged. Funnel CNBSSA/work-orders #839; register row 37.

### WO #11155 Keith Gate 1 narrow cure — Post-implementation audit (2026-12-16)

| Gate | Result |
|------|--------|
| Refs at start | branch `f4e943f892d816115b8ae273445528cc97c63eec`; develop `f7419f74a7ae1e539c6767c58dd67760d6bbbe20`; main `1f2a12ee85287d42e172ebf0b78e1bb9f6663f40` — matched gate; not moved |
| Keith blockers | All four confirmed at head (hand-mounted suites; incomplete guards/impact; tracked in-place mutations; CI fence incomplete) |
| Cure 1 | `registerAdminSetupHttp` / `createGeneralLimiter` / `createAuthLimiter` are the production registration used by `registerRoutes`; wiring tests call them after `csrfMiddleware` (index order); limiter behaviour exercised |
| Cure 2 | Non-admin upgrade, SUPER_ADMIN_EMAIL absent, malformed body, full creation fields, health/ready POST exemptions, ungrouped embedder regressions |
| Cure 3 | Removed tracked `scripts/wo-11155-mutations.mjs`; mutations run external/temporary only; 5/5 FAIL then restored green |
| Cure 4 | Eight Actions workflows named (tree has 7 YAMLs; `cleanup-merged-branches` still active in API); Journey Tests steps named; `npm run check` shows only three `@sentry/node` errors |
| `npm test` | Pass — 734 (was 691 at prior head) |
| Accounting | N/A — trial balance / s86(4) LPFF/Fidelity Fund; creation `virtualCardBalance` `"1000.00"` pinned |
| Track B | Unchanged; no PR (autoCreatePr false) |

### WO #11155 Keith Gate 1 cure 2 (proof-only blockers) — Post-implementation audit (2026-12-16)

| Gate | Result |
|------|--------|
| Refs at start | `wo-11155` `c35653899a9ac780ab6acb387dbc61d786ad352f`; develop `f7419f74a7ae1e539c6767c58dd67760d6bbbe20`; main `1f2a12ee85287d42e172ebf0b78e1bb9f6663f40` — matched; not moved |
| Blockers reproduced | (1) `mountAdminSetupRateLimiters` tests-only; (2) POST /health vacuous for isExempt; impact `toContain` pins; (3) mutation FAIL titles ellipsized / digests absent |
| Cure A | `routes.ts` calls `mountAdminSetupRateLimiters` (all `AUTH_LIMITER_PATHS` + general); CSRF→limiters→route behavioural; mount-after-route mutation bites |
| Cure B | Health scoped as non-/api early return (not isExempt); `/api/health*` still CSRF-gated; every auth mount + adjacent POSTs executed; storage callers enumerated with honest bounds |
| Cure C | Ephemeral `/tmp` mutations; full FAIL titles, digests before/after, transcripts in artifacts; 6/6 RED then restored; `csrfProtection.ts` byte-identical to develop |
| `npm test` | Pass — 726 |
| `npm run check` | Exit 1 — only three `@sentry/node` errors in `server/errorReporting.ts` (builder env; unchanged scope) |
| CI | check-runs/statuses **0/0/0, not green**; eight workflows named; Journey Tests unrun (no PR; local ≠ CI) |
| Accounting | N/A — trial balance / s86(4) LPFF/Fidelity Fund; `virtualCardBalance` `"1000.00"` pinned |
| Track B | Unchanged; branch only; no PR (autoCreatePr false) |

### WO #11155 Keith Gate 1 cure 3 (proof-only blockers) — Post-implementation audit (2026-12-16)

| Gate | Result |
|------|--------|
| Refs at start | `wo-11155` `6154285db9ce9b9eaf1e0a90af98105fa49d9458`; develop `f7419f74a7ae1e539c6767c58dd67760d6bbbe20`; main `1f2a12ee85287d42e172ebf0b78e1bb9f6663f40` — matched; not moved |
| Blockers reproduced | (1) one missing-CSRF at authMax 1 is 403 under BOTH orders; (2) client pages OR-loop + grouped storage includes; adjacent omitted invitations/approve/delivered; (3) mutation evidence canvas/artifact-path only |
| Cure 1 | Strong CSRF-before-limiters: repeated missing-CSRF beyond max stay 403 csrfFailed; valid-CSRF failures then trip 429; limiter-before-csrf bite proves distinction |
| Cure 2 | Ungrouped impact: each client CSRF page (header actually sent, no OR); each Keith-named storage call site + commercial/routes.ts:267; each of 14 AUTH_LIMITER_PATHS mounts + adjacent CSRF POSTs incl invitations/approve/delivered |
| Cure 3 | Ephemeral mutations only (no tracked rewrite script); full FAIL titles, exits, sha256 before/mutated/restored inline; 5/5 RED then restored green; `csrfProtection.ts` byte-identical to develop |
| `npm test` | Suites `adminSetup.csrf` + `csrfProtection` — 120 passed (local) |
| `npm run check` | Scoped: `check-migration-drift` + `check-pwa-assets` + `check-workflows` + `check-map-tiles` + `tsc`; builder-local tsc may still report `@sentry/node` (pre-existing env) |
| CI | check-runs/statuses **0/0/0, not green**; eight workflows: Cleanup merged claude branches, Daily Audit Gate, Daily Reliability Agent, iOS build, Journey Tests, Production Watch, Vendor node_modules for cloud agent, Weekly Founder Backlog Reminder; Journey Tests steps: buttons-kept, Migrate, Build, Run journeys, Install Chromium+WebKit, layout Chromium, layout WebKit, every-button — unrun (no PR; local ≠ CI) |
| Accounting | N/A — trial balance / s86(4) LPFF/Fidelity Fund; `virtualCardBalance` `"1000.00"` pinned |
| Track B | Unchanged; branch only; no PR (autoCreatePr false) |

### WO #11155 Keith Gate 1 cure 4 (proof-only blockers) — Post-implementation audit (2026-12-16)

| Gate | Result |
|------|--------|
| Refs at start | `wo-11155` `e984fc1417c583afa16942e199b49e523debc9fd`; develop `f7419f74a7ae1e539c6767c58dd67760d6bbbe20`; main `1f2a12ee85287d42e172ebf0b78e1bb9f6663f40` — matched; not moved |
| Blockers reproduced | (1) nine client-page tests were source pin + self-built headers mirror (no fetch executed); (2) mutation evidence abbreviated (ellipsis / missing restored digests / missing RED passed counts) |
| Cure 1 | Extracted behaviour-identical `client/src/lib/pageCsrfRequests.ts`; nine pages call helpers; each embedder test executes helper under stubbed fetch and asserts `X-CSRF-Token` actually sent + page still calls helper |
| Cure 2 | Five ephemeral mutations (no tracked rewrite script); full FAIL titles, exits, sha256 before/mutated/restored, passed/failed/skipped RED and restored inline; 5/5 RED then restored; `csrfProtection.ts` byte-identical to develop |
| `npm test` | 792 passed (local); targeted `adminSetup.csrf` + `csrfProtection` 120 passed |
| `npm run check` | Exit 1 — only three `@sentry/node` errors in `server/errorReporting.ts` (builder env; unchanged scope: migration-drift, pwa-assets, workflows, map-tiles, tsc) |
| CI | check-runs/statuses **0/0/0, not green**; eight workflows named; Journey Tests steps named — unrun (no PR; local ≠ CI) |
| Accounting | N/A — trial balance / s86(4) LPFF/Fidelity Fund; `virtualCardBalance` `"1000.00"` pinned |
| Track B | Unchanged; branch only; no PR (autoCreatePr false) |

*Update this file at the end of every autonomous engagement.*
