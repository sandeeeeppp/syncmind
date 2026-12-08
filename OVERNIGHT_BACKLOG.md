# SyncMind Overnight Hardening Backlog (`overnight/hardening`)

> **Baseline:** `main` @ `v3.3.0` (`development` live-verified, *Runs on Atlassian* eligible).  
> **Rules:** Coordinator assigns 1 ticket at a time. `@builder` fixes cleanly with zero feature bloat. `@verifier` runs full verification (`npm run typecheck`, `npm test`, `npm run build:ui`, `forge lint`, `forge eligibility`, real `forge logs`, browser UI/Dark Mode checks). Coordinator commits after each verified PASS.

---

## Seed Tickets

### `[P0-1]` Production Environment Readiness (`forge deploy -e production`)
- **Status:** `TODO`
- **Owner:** `@builder` (after `@researcher` audit)
- **Scope:**
  - Verify whether any hardcoded `development` assumptions exist across `manifest.yml`, `src/**`, `static/syncmind-ui/**`, `README.md`, `JUDGES.md`.
  - Check `forge deploy -e production --non-interactive` & `forge eligibility -e production --non-interactive` readiness (without breaking the live `development` installation on `one-atlas-gpnz.atlassian.net`).
- **Acceptance Criteria:**
  1. Zero hardcoded environment bugs in app code/UI/docs.
  2. Documented `forge deploy -e production` + `forge eligibility -e production` check passes cleanly (or any prerequisite like `--approve MAJOR_VERSION_RULE` / Distribution link steps logged clearly).

### `[P0-2]` Fresh-Site Judge Cold-Start & Jira-Only Degradation Audit
- **Status:** `TODO`
- **Owner:** `@builder`
- **Scope:**
  - Trace and harden what happens on a brand-new blank Jira Space with zero `@forge/kvs` data AND when Confluence is NOT installed (`compatibility.confluence.required: false`).
  - Ensure `SyncMind Control Plane`, `SyncMind Working Memory & Audit`, and `SyncMind Memory` show a crisp 1-click onboarding state (`Run 4-Step Demo` / `Seed Sample Tickets`) with zero error banners, 404 popups, or crashes.
- **Acceptance Criteria:**
  1. Blank project key (`NEWPROJ`) renders clean empty/onboarding states across Control Plane, Issue Panel, and Issue Context.
  2. Absent Confluence degrades silently without error banners in Jira views.

### `[P0-3]` Visual Polish & Jira Dark Mode Sweep
- **Status:** `TODO`
- **Owner:** `@builder` -> `@verifier` (browser visual audit)
- **Scope:**
  - Audit `IssuePanelView.tsx`, `ProjectPageView.tsx`, `BlastRadiusSvg.tsx`, `styles.css`, and `jira-context.tsx` in **both Jira Light Mode and Jira Dark Mode**.
  - Wire `@forge/bridge` `view.theme.enable()` and Atlassian design CSS custom property fallbacks (`--ds-*`) in `static/syncmind-ui/` if Custom UI light colors clash in Dark Mode.
  - Ensure zero console errors, zero horizontal overflow/clipping (especially right rail next to Rovo Chat), clean Blast-Radius SVG contrast, and working copy buttons/fallbacks.
- **Acceptance Criteria:**
  1. Custom UI switches cleanly between Jira Light Mode and Dark Mode with crisp contrast.
  2. Browser inspection screenshots confirm clean readability in Light + Dark Mode and narrow sidebar.

### `[P0-4]` Clean Repo Security & Judge Package Prep
- **Status:** `TODO`
- **Owner:** `@builder`
- **Scope:**
  - Scan all tracked files (`git ls-files`, `.ts`, `.tsx`, `.md`, `.tex`, `.json`, `.yml`) to verify zero leaked Atlassian API tokens (`ATATT3x...` real tokens), OAuth tokens, personal passwords, or local scratch artifacts. (Ensure intentional test fixture strings are clearly harmless mock patterns if any.)
  - Polish `README.md` & `JUDGES.md` and create `DEVPOST_SUBMISSION.md` (anchored on **Best App with Atlassian MCP**, architecture, exact judge install/demo steps) + `DEMO_SCRIPT_3MIN.md` (timestamped `0:00–3:30` click-by-click video script, zero buzzword soup).
- **Acceptance Criteria:**
  1. Zero real secrets/tokens in tracked files.
  2. `DEVPOST_SUBMISSION.md`, `DEMO_SCRIPT_3MIN.md`, `README.md`, and `JUDGES.md` are cohesive, accurate, and match live `v3.3.0+`.

### `[P1-5]` Regression Tests for All Live Bugs Caught Today
- **Status:** `TODO`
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
*(Appended below by `@researcher` after auditing Codegeist 2026 rules, Forge Sharing links, Dark Mode tokens, and live code/UI)*
