# SyncMind Morning Briefing & Launch Playbook

**Branch:** `overnight/hardening` (branched from `main` @ `370edd3`)  
**Deployments Live Now:**
- `development`: **`[3.7.0]`** — **Runs on Atlassian** eligible · Installed on [`one-atlas-gpnz.atlassian.net`](https://one-atlas-gpnz.atlassian.net) (`Jira` + `Confluence`, Version `3`, `Up-to-date`)
- `production`: **`[2.2.0]`** — **Runs on Atlassian** eligible · Installed on [`sammy244345.atlassian.net`](https://sammy244345.atlassian.net) (`Jira` + `Confluence`, Version `2`, `Up-to-date`)

**External Forge MCP URL:** `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`

---

## 1. Executive Summary

### What Was Verified Overnight & During Clean-Site Trial
1. **Production Build & Fresh-Site Cold Start (`sammy244345.atlassian.net`, `production`):**
   - Installed `production` **Jira-only first** (`forge install -e production --product jira --site sammy244345.atlassian.net`), opened `SyncMind Control Plane` from Jira Apps, and confirmed clean `projects: []` cold-start handling (`COLD-START READY`, `DRIFT & REOPEN GUARDS: 0`, 4-step `SANDBOX-100` replay, `0` console errors, no crash from missing `SYNC` project or missing Confluence).
   - Then added **Confluence** (`production`) onto `sammy244345.atlassian.net` and verified the `SyncMind Spec Anchor` byline rendered `SyncMind · Ready to Sync` cleanly on a fresh Confluence page (`07-fresh-site-prod-confluence.png`), with `0` errors in `forge logs -e production`.
2. **Real Bugs Caught & Fixed Overnight:**
   - **TWG GraphQL Naming & Fallback (`P1-5`):** Tested & locked `[company]_[operation]` Teamwork Graph queries (`syncmind_spaceWorkItems`, `syncmind_pageContributors`), removed undefined `jiraWorkItem`/`title` expectations, fixed `parseIssueKeyFromWebUrl`, and verified `twgUsed: true` (`HTTP 200`, live neighbor/Confluence hydration) plus clean REST fallback.
   - **Fresh-Site `'SYNC'` Crash Eliminated (`P0-2`):** Removed hardcoded `'SYNC'` project assumption in `jira:globalPage` (`App.tsx`), added `ForgeAtlassianClient.listAccessibleProjects` + `getAccessibleProjects` resolver + Space selector + 0-space onboarding (`ProjectPageView.tsx`), and fixed `degraded` state reporting in `confluence-byline.tsx`.
   - **Dark Mode & Layout Overflow Polish (`P0-3` + Phase 3):** Enabled `view.theme.enable()`, mapped `styles.css` & `BlastRadiusSvg.tsx` to Atlassian `--ds-*` design tokens, fixed AC table wrapping & progress verdict coloring, added `<pre>` clipboard fallback (`IssuePanelView.tsx`), and shortened narrow right-rail button labels in `src/frontend/jira-context.tsx` (`'Details'` / `'Hide'`, `'Context:'`) after spotting slight right-edge clipping in `06-dark-mode-check.png`.
   - **Clean Repo Security & Documentation Alignment (`P0-4` + Phase 2/3):** Removed `-e development` default CLI assumption in `README.md`, aligned `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` across UI/docs, refactored synthetic redactor test literals for GitHub Push Protection, added `submission-assets/architecture.svg`, `DEVPOST_SUBMISSION.md`, and `DEMO_SCRIPT_3MIN.md`.
3. **Verification Results (Latest Run on Final Code):**
   - `npm run typecheck` (`tsc --noEmit`): **PASS** (exit `0`)
   - `npm test` (`vitest run`): **PASS** — **`4` files, `38/38` tests passed** (mocked `@forge/api` / `@forge/kvs` + `MemoryKvsStore`)
   - `npm run build:ui`: **PASS** (`tsc --noEmit && vite build`, `242` modules in `914ms`)
   - `forge lint --non-interactive`: **PASS** (`No issues found.`)
   - `forge eligibility -e production` & `development`: **PASS** — `production [2.2.0]` and `development [3.7.0]` both **Runs on Atlassian** eligible.

### Git Checkpoints on `overnight/hardening`
| Commit | Summary |
|---|---|
| `370edd3` (`main`) | Baseline `v3.3.0` live-verified state |
| `5d0de84` | Seed `OVERNIGHT_BACKLOG.md` |
| `8cf7ad4` | Expand backlog from Round 1 researcher audit |
| `e122da3` | `[P0-1]` Production deploy verification & remove hardcoded dev CLI default |
| `3a2b338` | `[P0-2]` Auto-discover projects & harden Jira-only cold start |
| `861a52b` | `[P0-3]` Dark Mode `--ds-*` tokens, overflow guards, clipboard fallback |
| `69bdd17` | `[P0-4]` Secret-scan safety + `DEVPOST_SUBMISSION.md` + `DEMO_SCRIPT_3MIN.md` |
| `6b36ace` | `[P1-5]` Regression tests for TWG, triggers, MCP URL, and cold start (`4` files, `38/38`) |
| `4a99286` | Finalize `OVERNIGHT_REPORT.md` |
| `1133622` | Phase 2–3 polish: `submission-assets/architecture.svg`, `04–07` screenshots, `README.md` overview, right-rail spacing |
| *(HEAD)* | Add `MORNING_BRIEFING.md` |

### Honest Screenshot & Asset Inventory (`submission-assets/`)
- **Ready Now:**
  - `submission-assets/architecture.svg` — Clean 3-beat diagram (Shared Dead-End Memory, Mid-Flight Drift Guard, Shadow Audit Receipt, `$0` Forge LLM / Runs on Atlassian) embedded in `README.md`.
  - `submission-assets/screenshots/04-rovo-shadow-audit.png` — Rovo Chat displaying `SyncMind write verdict` on `SYNC-1`.
  - `submission-assets/screenshots/05-confluence-byline.png` — Confluence `DR-001 Token Spec` `SyncMind · v2 (1 linked)` popover (`Tracked ADR v2`, `Confluence Clock (C): v2`, `SYNC-1 · BLOCKED`).
  - `submission-assets/screenshots/06-dark-mode-check.png` — Jira Dark Mode with `SyncMind Memory` right rail *(taken prior to the `[3.7.0]` `'Details'`/`'Hide'` right-rail label tightening; Jira was restored to Light Mode afterward)*.
  - `submission-assets/screenshots/07-fresh-site-prod-confluence.png` — Fresh `production` install on `sammy244345.atlassian.net` showing `SyncMind · Ready to Sync`.
- **Needs 1 Minute in Desktop Chrome:**
  - `01-control-plane-replay.png`, `02-blast-radius-heatmap.png`, `03-issue-panel-drift.png`: The IDE's sandboxed `webview_browser` masks cross-origin `*.cdn.prod.atlassian-dev.net` Custom UI iframes with a solid `#0d1321` block and blocks clicks inside them (`NAVIGATION_BLOCKED`). Native desktop Chrome renders them unmasked.

---

## 2. 5-Minute Founder Code Walkthrough (For Your Video & Q&A)

Use this plain-English tour to explain how SyncMind works without guessing or hand-waving:

1. **Causal Spec Drift Detection — `src/kernel/vector-clock.ts`**
   - SyncMind models every ticket's state as a 3-axis vector clock formatted via `formatClock(clock)` as `(J:n, C:n, A:n)`:
     - **`J` (Jira):** Bumped when ticket fields or Acceptance Criteria change (`avi:jira:updated:issue`).
     - **`C` (Confluence):** Bumped when a linked Confluence spec/ADR page is edited (`avi:confluence:updated:page`).
     - **`A` (Agent):** Bumped on agent checkpoints, evidence, and handoffs.
   - When a coding agent checkpoints against an `observedClock` (`checkpoint`), `normalizeClock` + clock comparison compute `staleDims` (e.g., `["J","C"]`) and `delta` — catching mid-flight drift even if the agent is still using its cached prompt context.

2. **Deterministic Dead-End & Bi-Temporal Memory — `src/kernel/memory.ts`**
   - Instead of calling an external LLM (`$0` Forge LLM cost, deterministic & reproducible), memory reconciliation compares normalized `(symbol, scope)` tokens using `jaccardSimilarity(tokens, c.tokens)`:
     - **`NEGATIVE_KNOWLEDGE`** atoms carry `status: 'DO_NOT_RETRY'`, `tier: 'CORE'`, `attempt_signature`, `failure_reason`, and incremented `failure_count` so a second model doesn't repeat the same dead-end migration/command.
     - **Standard atoms (`CONTRACT`, `DECISION`, `CONTEXT_FACT`, `EVIDENCE`):**
       - `explicit_invalidate` -> marks matching atoms `INVALIDATED`
       - `bestJaccard >= 0.88` -> `NOOP` (duplicate suppressed, increments `hit_count`)
       - `0.45 <= bestJaccard < 0.88` -> `UPDATE` (marks old atom `status = 'SUPERSEDED'` with `invalid_at = nowIso`, adds refined atom linked via `supersedes_id`)
       - `bestJaccard < 0.45` -> `INVALIDATE` old divergent atom + `ADD` replacement
   - `queryMemoryAt(atoms, validAtIso, ingestedAtIso?)` supports bi-temporal point-in-time inspection, while automatic redaction strips secrets/PII before writing (`redactionCount`, `redactedTypes`).

3. **Fail-Closed Orchestration & Atlassian Graph — `src/service/syncmind-service.ts`**
   - `SyncMindService` is the single stateful domain boundary used by both Forge UI resolvers and `rovo:mcp` tools:
     - `preflight` hydrates context (`api.asUser()`, Teamwork Graph `syncmind_spaceWorkItems` & `syncmind_pageContributors` with clean REST fallback), compiles AC checklist + active `DO_NOT_RETRY` guardrails + neighbor blast radius, and reports an audit `verdict` (`PASS` / `DRIFT` / `BLOCKED` / `UNAUDITED`).
     - `acquireLease` prevents two IDEs/models from colliding on the same issue; `checkpoint` ingests redaction-safe atoms and flags `staleDims`; `submitEvidence` evaluates AC coverage and receipt verdict; `resolveLoop` records `COMPLETED` / `HANDOFF` / `BLOCKED` and releases the lease.
     - `writeShadowVerdict` and `flagDrift` let Rovo Shadow Reviewer stamp verifiable audit verdicts into Jira `@forge/kvs`.

4. **Thin Fail-Closed MCP / Rovo Action Surface — `src/handlers/actions.ts`**
   - Every Forge/Rovo action handler (`preflightAction`, `acquireLeaseAction`, `checkpointAction`, `submitEvidenceAction`, `resolveLoopAction`, `writeVerdictAction`, `flagDriftAction`) unwraps payloads safely (handling both JSON strings from MCP schema args and arrays), attaches caller identity via `extractPassport(p, context)`, and invokes `SyncMindService` with `{ requireUserAuth: true }`.

---

## 3. Exact Morning Launch Checklist

1. **Rotate Exposed API Token (Security Hygiene — 1 min):**
   - Revoke the `ATATT3x...` Atlassian API token shared earlier at [`id.atlassian.com/manage-profile/security/api-tokens`](https://id.atlassian.com/manage-profile/security/api-tokens).
2. **Run 1-Click Live `rovo:mcp` OAuth Verification (2 min):**
   - In PowerShell (`d:\projects\context is all you need`):
     ```powershell
     node scripts/e2e-mcp-live.mjs --open
     ```
   - Click **Accept** in desktop Chrome when Atlassian OAuth prompts (handles `http://localhost:<port>/callback` natively).
   - Verify with:
     ```powershell
     forge logs -e development --limit 40 --since 10m
     ```
   - **If `tools/list` returns `"not allowed to expose its tools over the external MCP endpoint"`** (known Jira+Confluence dual-install toggle quirk): temporarily run `forge uninstall --product confluence -e development -s one-atlas-gpnz.atlassian.net`, toggle **Disable -> Enable** on MCP tools in `admin.atlassian.com`, re-run `node scripts/e2e-mcp-live.mjs --open`, then run `forge install --product confluence -e development -s one-atlas-gpnz.atlassian.net --non-interactive --confirm-scopes`.
   - Once verified, delete `scripts/e2e-mcp-live.mjs` locally (`gitignored` already).
3. **Capture Unmasked Custom UI Screenshots in Desktop Chrome (`1440x900`, 3 min):**
   - Open [`one-atlas-gpnz.atlassian.net`](https://one-atlas-gpnz.atlassian.net) in desktop Chrome (1440x900) and replace/add:
     1. `submission-assets/screenshots/01-control-plane-replay.png` (`SyncMind Control Plane` Replay Reality walkthrough)
     2. `submission-assets/screenshots/02-blast-radius-heatmap.png` (`SyncMind Control Plane` Blast-Radius SVG Graph & Heatmap)
     3. `submission-assets/screenshots/03-issue-panel-drift.png` (`SYNC-1` `SyncMind Working Memory & Audit` showing `DO_NOT_RETRY` + `staleDims` Drift Guard)
     4. *(Optional refresh)* `submission-assets/screenshots/06-dark-mode-check.png` on `[3.7.0]` in Jira Dark Mode showing both the unmasked Custom UI panel and the tightened `'Details'`/`'Hide'` right-rail buttons.
4. **Merge `overnight/hardening` -> `main` & Push to GitHub (1 min):**
   ```powershell
   git checkout main
   git merge --ff-only overnight/hardening
   git push origin main
   ```
5. **Enable External Forge Sharing Link for Judges (1 min):**
   - Open Developer Console -> **Distribution**: [`developer.atlassian.com/console/myapps/e92f7179-53ac-43b6-b9e4-09f1a379474c/manage/distribution`](https://developer.atlassian.com/console/myapps/e92f7179-53ac-43b6-b9e4-09f1a379474c/manage/distribution)
   - Set **Sharing** -> **Share with external users**, save support/privacy links, and copy the external installation link into your Devpost form (**never** paste the developer-only Console URL as the install link).
6. **Record Demo Video & Submit Devpost (`<= 3:30` video, due Dec 22, 2026 @ 12:00 PM PST):**
   - Record following [`DEMO_SCRIPT_3MIN.md`](file:///d:/projects/context%20is%20all%20you%20need/DEMO_SCRIPT_3MIN.md) and submit using [`DEVPOST_SUBMISSION.md`](file:///d:/projects/context%20is%20all%20you%20need/DEVPOST_SUBMISSION.md) + `submission-assets/`.
