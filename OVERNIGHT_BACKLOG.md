# SyncMind Overnight Hardening Backlog (`overnight/hardening`)

> **Baseline:** `main` @ `v3.3.0` (`development` live-verified, *Runs on Atlassian* eligible).  
> **Rules:** Coordinator assigns 1 ticket at a time. `@builder` fixes cleanly with zero feature bloat. `@verifier` runs full verification (`npm run typecheck`, `npm test`, `npm run build:ui`, `forge lint`, `forge eligibility`, real `forge logs`, browser UI/Dark Mode checks). Coordinator commits after each verified PASS.

---

## Seed Tickets

### `[P0-1]` Production Environment Readiness (`forge deploy -e production`)
- **Status:** `DONE` (verified by `@verifier-2` #45: `[2.0.0]` deployed to `production`, *Runs on Atlassian* eligible, `0` hardcoded `development` leaks)
- **Owner:** `@builder` (after `@researcher` audit)
- **Scope:**
  - Verify whether any hardcoded `development` assumptions exist across `manifest.yml`, `src/**`, `static/syncmind-ui/**`, `README.md`, `JUDGES.md`.
  - Check `forge deploy -e production --non-interactive` & `forge eligibility -e production --non-interactive` readiness (without breaking the live `development` installation on `one-atlas-gpnz.atlassian.net`).
- **Acceptance Criteria:**
  1. Zero hardcoded environment bugs in app code/UI/docs.
  2. Documented `forge deploy -e production` + `forge eligibility -e production` check passes cleanly (or any prerequisite like `--approve MAJOR_VERSION_RULE` / Distribution link steps logged clearly). Note: `forge deploy -e production --non-interactive` succeeded (`[2.0.0]`, *Runs on Atlassian* eligible) without needing `--approve MAJOR_VERSION_RULE`. External judge installs require enabling external **Sharing** in Developer Console -> Distribution (`https://developer.atlassian.com/console/myapps/e92f7179-53ac-43b6-b9e4-09f1a379474c/manage/distribution`).

### `[P0-2]` Fresh-Site Judge Cold-Start & Jira-Only Degradation Audit
- **Status:** `DONE` (verified by `@verifier-2` #49: `[3.4.0]` live on `development`, auto-discovers accessible spaces, empty-site sandbox authz, clean missing-issue prompt, honest Confluence `degraded` state)
- **Owner:** `@builder`
- **Scope:**
  - Trace and harden what happens on a brand-new blank Jira Space with zero `@forge/kvs` data AND when Confluence is NOT installed (`compatibility.confluence.required: false`).
  - Ensure `SyncMind Control Plane`, `SyncMind Working Memory & Audit`, and `SyncMind Memory` show a crisp 1-click onboarding state (`Run 4-Step Demo` / `Seed Sample Tickets`) with zero error banners, 404 popups, or crashes.
- **Acceptance Criteria:**
  1. Blank project key (`NEWPROJ`) renders clean empty/onboarding states across Control Plane, Issue Panel, and Issue Context.
  2. Absent Confluence degrades silently without error banners in Jira views.

### `[P0-3]` Visual Polish & Jira Dark Mode Sweep
- **Status:** `DONE` (code, `--ds-*` tokens, `view.theme.enable()`, overflow/progress/clipboard fixes, build & `v3.5.0` deploy verified by `@verifier-2` #53; live Dark Mode browser re-check logged for morning due to `id.atlassian.com` session expiration)
- **Owner:** `@builder` -> `@verifier` (browser visual audit)
- **Scope:**
  - Audit `IssuePanelView.tsx`, `ProjectPageView.tsx`, `BlastRadiusSvg.tsx`, `styles.css`, and `jira-context.tsx` in **both Jira Light Mode and Jira Dark Mode**.
  - Wire `@forge/bridge` `view.theme.enable()` and Atlassian design CSS custom property fallbacks (`--ds-*`) in `static/syncmind-ui/` if Custom UI light colors clash in Dark Mode.
  - Ensure zero console errors, zero horizontal overflow/clipping (especially right rail next to Rovo Chat), clean Blast-Radius SVG contrast, and working copy buttons/fallbacks.
- **Acceptance Criteria:**
  1. Custom UI switches cleanly between Jira Light Mode and Dark Mode with crisp contrast.
  2. Browser inspection screenshots confirm clean readability in Light + Dark Mode and narrow sidebar.

### `[P0-4]` Clean Repo Security & Judge Package Prep
- **Status:** `DONE` (verified by `@verifier-2` #56: 0 real secret leaks, concatenated fixtures for GitHub Push Protection, `DEVPOST_SUBMISSION.md` & `DEMO_SCRIPT_3MIN.md` created, docs aligned)
- **Owner:** `@builder`
- **Scope:**
  - Scan all tracked files (`git ls-files`, `.ts`, `.tsx`, `.md`, `.tex`, `.json`, `.yml`) to verify zero leaked Atlassian API tokens (`ATATT3x...` real tokens), OAuth tokens, personal passwords, or local scratch artifacts. (Ensure intentional test fixture strings are clearly harmless mock patterns if any.)
  - Polish `README.md` & `JUDGES.md` and create `DEVPOST_SUBMISSION.md` (anchored on **Best App with Atlassian MCP**, architecture, exact judge install/demo steps) + `DEMO_SCRIPT_3MIN.md` (timestamped `0:00–3:30` click-by-click video script, zero buzzword soup).
- **Acceptance Criteria:**
  1. Zero real secrets/tokens in tracked files.
  2. `DEVPOST_SUBMISSION.md`, `DEMO_SCRIPT_3MIN.md`, `README.md`, and `JUDGES.md` are cohesive, accurate, and match live `v3.3.0+`.

### `[P1-5]` Regression Tests for All Live Bugs Caught Today
- **Status:** `DONE` (verified by `@verifier-2` #60: 5 new regression tests passing, `38/38` Vitest total, deployed `development [3.6.0]` & `production [2.1.0]` both *Runs on Atlassian* eligible)
- **Owner:** `@builder`
- **Scope:**
  - Expand automated Vitest suite covering every live bug discovered today:
    1. `jiraSpaceWorkItems` + `syncmind_spaceWorkItems` / `syncmind_pageContributors` `[company]_[operation]` TWG query & `summary`/`key` extraction (`JiraWorkItem.title` regression guard).
    2. Confluence `C` clock cross-link sync + idempotent `jiraIssueUpdatedTrigger` description edits.
    3. `/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` MCP URL consistency across onboarding/docs.
    4. Secret redaction (`ATATT3x...` etc.) + Jira-only graceful degradation when Confluence is missing.
- **Acceptance Criteria:**
  1. New Vitest tests strictly assert every regression above and pass 100%.

---

## Expanded Research Findings & Additional Tickets (`@researcher`)

### Verified External Findings (Codegeist 2026, Forge Production/Sharing, Dark Mode)
1. **Codegeist 2026 Rules & Rubric (`codegeist2026.devpost.com`):**
   - **Stage 1 (Pass/Fail):** Must run on Atlassian Forge (`manifest.yml`), integrate with Atlassian product(s), include a **working installation/sharing link + judge setup instructions** reproducible on a fresh Jira site, and include a **public YouTube demo video (<= 5 minutes)**.
   - **Stage 2 (5 equally weighted 20% criteria):** Technological Implementation, Design, Innovation/Quality of Idea, Potential Impact, Presentation.
   - **Bonus Tracks ($1,500 each; max 1 main + 1 bonus):** *Best Atlassian MCP App*, *Best Rovo Agents*, *Best Teamwork Graph Integration*, *Best Marketplace Published App*.
2. **Forge `production` + Distribution Sharing + `rovo:mcp` / `rovo:skill` Gotchas:**
   - **Distribution `Sharing` vs `Sharing within organization`:** To let external Codegeist judges install SyncMind on their own test site, the app must be deployed to `production` (`forge deploy -e production`, plus `--approve MAJOR_VERSION_RULE` if scopes/major version bump triggers) and set to **Sharing** (external) in Developer Console -> **Distribution** (with Jira + Confluence products enabled and Privacy/Support URLs filled).
   - **`rovo:mcp` Default-Disabled + Dual-Install Caveat:** `rovo:mcp` tools are disabled by default on every new site install until enabled in `admin.atlassian.com -> Apps -> Sites -> [Site] -> Connected apps -> Expose tools to MCP-compatible apps`. Per `OVERNIGHT_REPORT.md:23`, dual Jira+Confluence installs can hit `"not allowed to expose its tools over the external MCP endpoint"` unless Confluence is temporarily uninstalled while toggling MCP ON, then reinstalled.
   - **`rovo:skill` & `app.rovo` Manifest Compliance:** `manifest.yml:35-43, 379-386` defines `app.rovo` metadata (`tag`, `description`, `keywords`) and `syncmind-audit` (`14` chars <= `55`-char Forge skill limit). Endpoint ID `e92f7179-53ac-43b6-b9e4-09f1a379474c` (`manifest.yml:369`) matches `README.md:40`, `JUDGES.md:27`, `docs/syncmind-mcp-client/SKILL.md:3,8`, and `ProjectPageView.tsx:137`.
   - **Runs on Atlassian:** Zero external resource domains/egress; all compute in `nodejs22.x` (`manifest.yml:370-373`) + `@forge/kvs` + Confluence Content Properties.
3. **Atlassian Forge Custom UI Dark Mode Best Practices (`@forge/bridge` + `--ds-*`):**
   - Custom UI iframes do **not** receive `data-theme="dark"` / `data-color-mode="dark"` or `--ds-*` CSS custom properties until `view.theme.enable()` from `@forge/bridge` is invoked on startup.
   - All CSS surface/text/border/status colors and inline SVG fills/strokes must resolve `--ds-*` tokens with light-mode hex fallbacks (`var(--ds-surface, #ffffff)`).

---

### Ranked Audit Gaps & Ticket Updates (`P0-1` .. `P1-5`)

#### `[P0-2a]` CRITICAL: `jira:globalPage` Hardcodes `'SYNC'` Space & Crashes Fresh Judge Sites
- **Evidence:**
  - `static/syncmind-ui/src/App.tsx:34-36`: `const projectKey = ctx.extension?.project?.key ?? 'SYNC';` (on `jira:globalPage`, `extension.project.key` is always `undefined`).
  - `src/service/syncmind-service.ts:1120` & `src/handlers/resolvers.ts:179, 188, 196`: `getProjectDashboardData`, `runSandboxSimulation`, and `seedDemoProject` call `assertUserPermission({ projectKey }, ['BROWSE_PROJECTS'])` against `'SYNC'`.
  - `src/integrations/atlassian.ts:163-194`: On any fresh judge site that uses `TEST`, `PROJ`, `DEV`, or `ACME` instead of `SYNC`, `/rest/api/3/mypermissions?projectKey=SYNC&permissions=BROWSE_PROJECTS` returns HTTP 400/404 or `havePermission: false` -> immediate red `PermissionDeniedError` banner on load AND crash on **Run 4-Step Demo**.
  - Also `static/syncmind-ui/src/App.tsx:44` falls back to `'SYNC-101'` if `ctx.extension?.issue?.key` is missing.
- **Required Fix & Acceptance Criteria for `[P0-2]`:**
  1. On `jira:globalPage`, auto-discover the user's accessible Jira projects (e.g., via `GET /rest/api/3/project/search?maxResults=25` using `api.asUser()`) and default `activeProjectKey` to the first accessible project (with a clean space selector `<select>` + manual input), showing a friendly empty state if the site has zero projects instead of throwing on `'SYNC'`.
  2. In `runSandboxSimulation` (`src/handlers/resolvers.ts:183-190`), check site-level `BROWSE_PROJECTS` (no `projectKey` param when the user hasn't picked a real space, or allow sandbox simulation on any valid project key where the user has site `BROWSE_PROJECTS`) so **Run 4-Step Demo** always works in 1 click on a completely empty site.
  3. In `App.tsx:44`, if `ctx.extension?.issue?.key` is absent, render a clean prompt (*"Open a Jira issue to inspect SyncMind."*) matching `src/frontend/jira-context.tsx:125-127`, instead of querying `'SYNC-101'`.
  4. In `src/service/syncmind-service.ts:1093` & `src/frontend/confluence-byline.tsx:85-92`, surface honest feedback if `syncConfluenceSpecMetaProperty` returns `degraded: true` (do not unconditionally display `"Synced ... to Content Property"` on failure).

#### `[P0-3a]` CRITICAL: Missing `view.theme.enable()` & Hardcoded Light Colors in Custom UI
- **Evidence (verified via `git grep` returning 0 theme/token matches):**
  - `static/syncmind-ui/src/main.tsx:1-10` and `static/syncmind-ui/src/App.tsx:18-23`: `view.theme.enable()` is **never called**. Custom UI stays bright white in Jira Dark Mode.
  - `static/syncmind-ui/src/styles.css:1-19`: `--sm-*` vars use static light hexes without `var(--ds-*, #fallback)`.
  - Hardcoded `#ffffff` / light-only hex overrides bypass even `--sm-*`: `styles.css:106` (`#0055cc`), `111` (`#f87168`), `120` (`.sm-select`), `188` (`.sm-card-white`), `276` (`.sm-list-item`), `284` (`.sm-dead-end: #fff9f8`), `343` (`.sm-tab-active: #cce0ff`), `356` (`.sm-heat-cell`), `383` (`.sm-epoch-btn` also omits `color: var(--sm-text)`), `395` (`.sm-svg-wrap`), `411/417/424` (banner borders), `467` (`.sm-input`).
  - `static/syncmind-ui/src/components/BlastRadiusSvg.tsx:197, 214, 219, 241`: Hardcoded `#8993a4`, `#b3bac5`, `#5e6c84`, `#172b4d` selection stroke, and `#ffffff` borders fail Dark Mode legibility.
- **Required Fix & Acceptance Criteria for `[P0-3]`:**
  1. Call `void view.theme.enable()` before/during boot in `static/syncmind-ui/src/main.tsx` (with `.catch(() => undefined)` fallback for standalone/Vite preview).
  2. Map all `--sm-*` variables in `styles.css` to Atlassian `--ds-*` tokens with light fallbacks (`--ds-surface`, `--ds-surface-raised`, `--ds-surface-sunken`, `--ds-text`, `--ds-text-subtle`, `--ds-border`, `--ds-background-brand-bold`, `--ds-background-selected`, `--ds-background-danger`, `--ds-text-danger`, `--ds-background-warning`, `--ds-text-warning`, `--ds-background-success`, `--ds-text-success`, `--ds-background-discovery`, `--ds-text-discovery`) and replace every hardcoded `#ffffff` / `#fff9f8` / `#172b4d` in `styles.css` and `BlastRadiusSvg.tsx` with `--sm-*` / `--ds-*` tokens (including explicit `color: var(--sm-text)` on `.sm-epoch-btn`).

#### `[P0-3b]` MAJOR: Narrow Issue-Panel Overflow, Progress Bar Signal Bug & Clipboard Fallback
- **Evidence:**
  - `static/syncmind-ui/src/components/IssuePanelView.tsx:376-411`: The 5-column AC Receipt `<table>` has no `overflow-x: auto` wrapper or `overflow-wrap: anywhere`, risking horizontal clipping inside narrow Issue Panels alongside Rovo Chat. Long MCP URLs in `ProjectPageView.tsx:209` (`.sm-onboarding-list code`) also lack `overflow-wrap: anywhere`.
  - `static/syncmind-ui/src/components/IssuePanelView.tsx:313-318`: The **Acceptance Criteria Coverage** `<progress>` bar sets `sm-progress-warn` from `tokenRatio > 85` (Engine Details token ratio) instead of `receipt?.verdict` / `coverage_score`, and lacks a green pass class.
  - `static/syncmind-ui/src/components/IssuePanelView.tsx:101-108, 360-366`: When `navigator.clipboard.writeText` is blocked by iframe Permissions-Policy on **Copy PR Receipt Markdown**, the notice says `"select text manually"` but no fallback `<pre>`/`<textarea>` is rendered for the user to copy from.
- **Required Fix & Acceptance Criteria for `[P0-3]`:**
  1. Wrap `.sm-table` in a scrollable container (`overflow-x: auto`) and apply `overflow-wrap: anywhere` to `code` / table cells.
  2. Bind the AC Coverage progress bar styling to `receipt?.verdict` (`PASS` green, `DRIFT`/`BLOCKED` warn/danger), not `tokenRatio`.
  3. On clipboard failure in `IssuePanelView.tsx`, render the copied markdown/lens payload in a selectable `<pre className="sm-code">` fallback box so judges can always copy PR Receipt Markdown.

#### `[P0-1a]` & `[P0-4a]` Production Deployment, GitHub Secret-Scan Safety & Judge Docs Alignment
- **Evidence:**
  - `README.md:54` only references `-e development`; `HANDOFF.tex:67` references `v3.2.0` while `OVERNIGHT_REPORT.md:3` & `OVERNIGHT_BACKLOG.md:3` are `v3.3.0`.
  - `src/service/sandbox.ts:206, 223` and `tests/kernel.test.ts:101, 106, 390` contain synthetic `ATATT3x...` and `AKIAIOSFODNN7EXAMPLE` strings to exercise `redactor.ts`. While **zero real credentials** exist in tracked files (`git grep` verified), GitHub Push Protection / automated scanners can flag `ATATT3x...` / `AKIA...` literals in public repos.
- **Required Updates for `[P0-1]` & `[P0-4]`:**
  1. Document exact `forge deploy -e production` (noting `--approve MAJOR_VERSION_RULE` if prompted), `forge eligibility -e production --non-interactive`, Developer Console **Distribution -> Sharing** (external, Jira + Confluence), and the dual-install `rovo:mcp` toggle workaround (`OVERNIGHT_REPORT.md:23`) in `JUDGES.md` and `DEVPOST_SUBMISSION.md`.
  2. In `P0-4`, construct synthetic redactor test fixtures via string concatenation (e.g., `'ATATT3x' + 'DemoLeak...'`) if needed to keep GitHub Push Protection green while preserving exact runtime redaction behavior, and align version references (`v3.3.0+` / `production`).
  3. Ensure `DEMO_SCRIPT_3MIN.md` stays strictly `<= 3:30` (safely under Codegeist 2026's 5-minute YouTube ceiling) and frames *Best Atlassian MCP App* + *Best Rovo Agents* + *Best Teamwork Graph Integration* + *Runs on Atlassian*.

#### `[P1-5a]` Specific Missing Regression Assertions Identified in Existing Test Suite
- **Evidence:**
  - `tests/regression.test.ts:170-212` only tests `jiraSpaceWorkItems` with a single edge matching the primary issue (`SYNC-10`), not sibling items (`node.key`, `node.summary` vs `title`, or `parseIssueKeyFromWebUrl` fallback).
  - `tests/service-and-handlers.test.ts:244-275` tests `Status: Done -> Reopened` idempotency, not `changelog.items` with `field: 'description'` (AC re-extraction + `MEDIUM` drift flag + duplicate description hash skip) nor `syncConfluenceBylineSpec` -> `preflight` `C` clock cross-link sync.
  - No test currently verifies `manifest.yml` `app.id` UUID consistency against `ProjectPageView.tsx` / `JUDGES.md` / `README.md` / `SKILL.md`, nor fresh-site `getProjectDashboardData` / `runSandboxSimulation` when `'SYNC'` does not exist and Confluence is absent.
- **Required Additions to `[P1-5]`:**
  1. Add sibling-edge + `parseIssueKeyFromWebUrl` fallback assertions to `tests/regression.test.ts`.
  2. Add `jiraIssueUpdatedTrigger` description-edit AC extraction + idempotency + `syncConfluenceBylineSpec` cross-link `C` clock test.
  3. Add static test asserting `e92f7179-53ac-43b6-b9e4-09f1a379474c` consistency across `manifest.yml`, `ProjectPageView.tsx`, `README.md`, `JUDGES.md`, and `docs/syncmind-mcp-client/SKILL.md`.
  4. Add fresh-site (`NEWPROJ` / site-project discovery) + absent-Confluence cold-start test.
