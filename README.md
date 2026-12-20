# SyncMind — Cross-Agent Working Memory, Spec-Drift Guard & Verification for Jira & Confluence

![Runs on Atlassian](https://img.shields.io/badge/Forge-Runs%20on%20Atlassian%20Eligible-1F845A?style=flat-square)
![Production](https://img.shields.io/badge/Forge%20Production-v3.0.0-0C66E4?style=flat-square)
![LLM Cost](https://img.shields.io/badge/Forge%20LLM%20Cost-%240%20%28Zero%20Egress%29-0C66E4?style=flat-square)
![Tests](https://img.shields.io/badge/Vitest-90%2F90%20Passing-216E4E?style=flat-square)
![Runtime](https://img.shields.io/badge/Forge%20Runtime-nodejs22.x%20%28arm64%29-44546F?style=flat-square)

**SyncMind** is a native **Atlassian Forge** app (`production [3.0.0]`) built for **Codegeist 2026** (*"Build with context. Ship with confidence."*) that gives external AI coding agents (**Cursor**, **Claude Code**, **Antigravity**, **VS Code**), **Rovo Agents**, and human reviewers a shared, deterministic working memory, cooperative lock manager, live spec-drift guard, and Acceptance Criteria verification kernel across Jira and Confluence — at **$0 Forge LLM cost** and **zero external network egress** (*Runs on Atlassian* eligible).

> **1-Click Judge Install (Jira + optional Confluence):**
> [Install SyncMind on your Atlassian site (Forge Distribution Sharing)](https://developer.atlassian.com/console/install/e92f7179-53ac-43b6-b9e4-09f1a379474c?signature=AYABeK17ovy0HFTZtbsFGg8fAYUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBymoM85Jz4Bu2M%2Fs%2BQBIBJgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIZGQcR4rNpMaG8pWgIBEIA72qRhMAO44LC1k47%2B3JWLhPM7BrHTErdYkmfCDKLRJBver1KzQyyLUthg79Q53X3SvBARWHgrwbQVFFUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGR2yszIYnOqibVivrPj319AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMffPk8Z8rqE2wWdpBAgEQgDvjKqtZhB7Nuw939RwQQMYI41cIyPMaS2NOhKMM%2FsRZpGQa29JjHPak95TMVMcP1mBCvgMTTclSMVoyzgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbZK2QiAUKMwlZ3lJTJztnAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxf%2FZ9W15YA8jkg2AMCARCAOwNdnYlYWAtRM5rE%2BaGdJ8FfwSVZQQxzjQH6PCcO%2BwZblZceX8zyGbVX%2BRY4oYX5hTHpvo5DieUE%2BnDiAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIjq3OUL61GNS4sZ2NEo%2BlD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIUCJS4RNGv3kiNq6jqJlKrPjpKYWpLc2Fz1PJloibUfh0s6PpG9OTA%2FqclAJycG7m8OEi5FMHp%2BU%2BQnMkZL8lzLec%3D&product=jira&product=confluence)

---

## Why SyncMind?

Modern engineering teams switch AI coding tools mid-ticket every day: a developer starts in Cursor, hands off to Claude Code or Antigravity, while a PM edits Jira Acceptance Criteria or a Confluence ADR in parallel, and a reviewer audits the work in Jira or Rovo. Without shared state:

1. **Agents repeat dead-ends** another session already disproved.
2. **Parallel sessions overwrite each other** or violate contracts pinned on linked sibling tickets.
3. **Silent Jira / Confluence spec edits** leave code verified against stale requirements.
4. **Reopened tickets** lose the root cause across spec changes, agent handoffs, and missing test proof.

SyncMind turns **Jira + Confluence + Teamwork Graph + `@forge/kvs`** into a single authoritative **Context Control Plane**.

![SyncMind Architecture](./submission-assets/architecture.svg)

---

## Live Product Tour (Production Jira & Confluence — `v3.0.0`)

| Minimalist Control Plane (`Project Risk Heatmap`) | Frosted `Connect IDE / Agent` Slide-Over Drawer |
|---|---|
| ![Minimalist Control Plane Light Mode](./submission-assets/screenshots/01-control-plane-overview.png) | ![Frosted Connect IDE / Agent Slide-Over Drawer](./submission-assets/screenshots/02-connect-ide-drawer.png) |
| **`KAN-1` Editorial Status Card & Verification Checklist** | **Live Spec-Change Guard & Inline Memory Composer (`Secret Guard`)** |
| ![KAN-1 Issue Panel Light Mode](./submission-assets/screenshots/03-kan1-minimalist-panel.png) | ![KAN-1 Expanded Alerts & Inline Composer Secret Guard](./submission-assets/screenshots/04-kan1-alerts-and-composer.png) |
| **Teamwork Graph Blast-Radius Map (`Dependencies & Reopen`)** | **Confluence `DR-001` Spec Anchor Byline (`Linked Issues: 1`)** |
| ![Teamwork Graph Blast-Radius Dependency Map](./submission-assets/screenshots/05-teamwork-graph-blast-radius.png) | ![Production Confluence DR-001 SyncMind Byline](./submission-assets/screenshots/06-confluence-dr001-byline.png) |
| **Clean Native Jira ADF Comment Receipt** | **Native Jira Dark Mode (`--ds-*` Control Plane)** |
| ![Native Jira Comments Tab Redacted ADF Receipt](./submission-assets/screenshots/07-jira-native-comment-receipt.png) | ![Jira Dark Mode Control Plane](./submission-assets/screenshots/08-dark-mode-control-plane.png) |

---

## Key Capabilities

### 1. Shared Dead-End Memory & Inline Memory Composer
- Record **Dead-Ends (`DO_NOT_RETRY`)**, **Decisions / Contracts**, and **AC Verification Evidence** directly inside Jira's Issue Panel (`Checklist & Actions` -> `+ Dead-End`, `+ Decision`, `+ Evidence`) or via Forge `rovo:mcp` from any coding IDE.
- **11-Rule Live Secret Guard** (`src/kernel/redactor.ts`): Detects and redacts Atlassian API tokens (`ATATT3x...`), JWTs, AWS/GitHub/GitLab/Slack/provider keys, `Authorization` headers, URL credentials, KV secrets, and PEM private keys — showing a live preview badge in the UI and scrubbing payloads before `@forge/kvs` or Jira comments.
- **Clause-Level Polarity Conflict Guard** (`src/kernel/memory.ts`): Flags contradictory directives on the same `(symbol, scope)` across negation and antonym pairs, surfaces an inline side-by-side resolution card (`Keep New` / `Keep Existing` / `Invalidate Both`), and strictly blocks non-`NEGATIVE_KNOWLEDGE` writes from overriding `DO_NOT_RETRY` guardrails.

### 2. 1-Click IDE Onboarding via Forge `rovo:mcp`
- Exposes 5 stateful tools over SyncMind's custom Forge `rovo:mcp` endpoint:
  ```text
  https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c
  ```
  Tools: `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop`.
- Built-in frosted **`Connect IDE / Agent`** slide-over drawer in `SyncMind Control Plane` (plus **`?` / `Start 30s Tour`** for the interactive 4-step sandbox walkthrough):
  - **Cursor** (`cursor://anysphere.cursor-deeplink/mcp/install?...` + `.cursor/mcp.json`)
  - **Claude Code** (`claude mcp add --transport http syncmind ...` + `.mcp.json`)
  - **Antigravity (`agy`)** (`agy mcp add syncmind ...` + `mcp_config.json`)
  - **VS Code** (`vscode:mcp/install?...` + `.vscode/mcp.json`)
  - Direct **Atlassian Admin MCP shortcut** (`admin.atlassian.com`) + 1-click `.cursorrules` and `CLAUDE.md` rule copy.

### 3. Live Spec-Drift Guard & Teamwork Graph Dependency Map
- **3-Component Vector Clocks `(J, C, A)`** (`src/kernel/vector-clock.ts`): Tracks Jira AC/status updates (`J`, via `avi:jira:updated:issue`), linked Confluence ADR updates (`C`, via `avi:confluence:updated:page` hashing `pageId + version + title` in the `syncmind-spec-meta` Content Property so every published Confluence version bump increments `C` cleanly without modifying page XML), and agent checkpoints (`A`).
- **Live Teamwork Graph** (`src/integrations/atlassian.ts`): Enriches Jira issue and Confluence ADR links with `jiraSpaceWorkItems` and `confluencePageContributors` via `api.asUser().requestTeamworkGraph(...)` (with null-safe Jira REST link expansion fallback) to power the interactive **Linked Tickets Map** (`BlastRadiusSvg.tsx`) with human contributor display names and 1–2 hop sibling-ticket collision detection.

### 4. Shadow Audit Receipts, Native Jira ADF Comments & Reopen Autopsies
- **Deterministic Confidence Receipts & Server-Side Monotonicity** (`src/kernel/contracts.ts`, `src/service/syncmind-service.ts`): Computes `PASS | DRIFT | BLOCKED` and weighted AC coverage (`0%–100%`) at **$0 LLM cost**. `writeShadowVerdict` enforces strict server-side monotonicity (`BLOCKED > DRIFT > UNAUDITED > PASS`), ensuring no caller or LLM can upgrade a deterministic `BLOCKED`/`DRIFT` receipt to `PASS` or wipe unresolved drift flags.
- **Rovo Shadow Reviewer** (`rovo:agent` + `rovo:skill` `skills/syncmind-audit/SKILL.md`): Audits receipts against Jira ACs and Confluence ADRs inside Atlassian's native Rovo experience.
- **1-Click Native Jira ADF Comment Publishing**: Posts a clean, secret-scrubbed **Atlassian Document Format (ADF)** Confidence Receipt directly to `/rest/api/3/issue/{issueKey}/comment` (gated on `ADD_COMMENTS`).
- **3-Lane Reopen Autopsy** (`src/kernel/autopsy.ts`): Automatically attributes `Done -> Reopened` regressions across `INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, and `EVIDENCE_CONTRACT_GAP`.
- **Minimalist Tactile Atlassian-Native UI (Light & Dark Mode)**: Built with `@atlaskit/tokens`, `--ds-*` tokens, `view.theme.enable()`, plain-English Editorial Status Cards, clickable **Project Risk Heatmap** cards, focused Issue Panel tabs (**`Checklist & Actions`**, **`Memory & Handoffs`**, **`Dependencies & Reopen`**), visual **Agent Handoff Timeline**, and collapsed-by-default **Engine Details**.

---

## Under the Hood: Pure-TS Kernel, Storage Concurrency & Forge Manifest

- **Deterministic Kernel (`src/kernel/`):**
  - `vector-clock.ts` — `(J, C, A)` clock comparison & stale-truth detection
  - `memory.ts` — Bi-temporal reconciliation (`ADD | UPDATE | INVALIDATE | CONFLICT | NOOP`), clause-level polarity & antonym detection, `DO_NOT_RETRY` immutability
  - `retrieval.ts`, `lens.ts`, `toon.ts` — BM25 + Reciprocal Rank Fusion over 1–2 hop neighbors, strict 4-tier role-budgeted context pruning (Tier-1 `DO_NOT_RETRY` protected), and **TOON** tabular compression — e.g. pruning `1,871` raw issue-memory tokens down to `294` compiled tokens (`~84%` payload reduction) in the `human_reviewer` lens
  - `lease.ts` — Cooperative advisory lease validation (TTL 30–7200s, hijack & expiry guards)
  - `contracts.ts` & `autopsy.ts` — Sibling-ticket contract collision detection, Confidence Receipts, 3-lane reopen attribution
  - `redactor.ts` — 11-rule secret redaction across nested objects and strings
- **Storage & Concurrency (`src/storage/kvs-store.ts`):**
  - Sharded per-issue `@forge/kvs` keys (`sm:issue:{key}`, `idx:{project}:{key}`) with `FAIL_IF_EXISTS` lock CAS (`sm:lock:*`), atomic single-winner stale-lock reaping (`sm:lock-reap:*`), bounded OCC retries, and 7-stage `<= 240 KiB` compaction preserving active `DO_NOT_RETRY` guardrails.
- **Privacy, Zero Egress & Fail-Closed Security (`src/integrations/atlassian.ts`, `src/handlers/`):**
  - Zero external servers, zero third-party analytics, and zero external network egress (*Runs on Atlassian* eligible); all data stays strictly inside Atlassian's Forge runtime and tenant `@forge/kvs` storage.
  - Enforces `/rest/api/3/mypermissions` via `api.asUser()` (`BROWSE_PROJECTS`, `EDIT_ISSUES`, `ADD_COMMENTS`); `api.asApp()` is strictly isolated to platform triggers.
  - Least-privilege scopes in `manifest.yml` (`write:page:confluence` retained strictly for Confluence REST API v2 Content Properties; unused scopes removed) and graceful degradation when Confluence is not installed (`compatibility.confluence.required: false`).
- **Forge Modules (`manifest.yml`):**
  - `rovo:mcp` (`syncmind-mcp-server`), `rovo:agent` (`syncmind-shadow-reviewer`), `rovo:skill` (`syncmind-audit`)
  - `trigger`: `avi:jira:updated:issue` (`ignoreSelf: true`), `avi:confluence:updated:page`
  - `jira:issueContext` & `confluence:contentBylineItem` (native UI Kit 2)
  - `jira:issuePanel`, `jira:projectPage`, `jira:globalPage` (Vite + React Custom UI)

---

## Repository Structure

```text
├── manifest.yml                      # Forge modules, least-privilege scopes, Rovo MCP/Agent/Skill & triggers
├── src/
│   ├── kernel/                       # Pure-TS deterministic memory, vector clocks, BM25/TOON, redactor
│   ├── service/                      # SyncMindService orchestration + 4-Step interactive sandbox
│   ├── storage/                      # Sharded @forge/kvs repository with FAIL_IF_EXISTS lock CAS
│   ├── integrations/                 # Jira REST v3, Confluence Content Properties & Teamwork Graph client
│   ├── handlers/                     # Rovo/MCP actions, UI resolvers & platform triggers
│   └── frontend/                     # Native UI Kit 2 (jira-context.tsx, confluence-byline.tsx)
├── static/syncmind-ui/               # Custom UI (React + Vite + @atlaskit/tokens + motion)
├── skills/syncmind-audit/            # Rovo Skill instructions (SKILL.md)
├── docs/
│   ├── PRD.md                        # Phase A & Phase B PRD with 18 checkable ACs
│   └── syncmind-mcp-client/SKILL.md  # External IDE agent MCP protocol skill
├── tests/                            # 90 Vitest unit, integration, regression & adversarial tests + E2E
├── JUDGES.md                         # 30-second judge quickstart & MCP setup guide
└── DEVPOST_SUBMISSION.md             # Codegeist 2026 submission write-up
```

---

## Quickstart & Local Verification

### Prerequisites
- Node.js 22+
- Atlassian Forge CLI (`npm install -g @forge/cli`) logged into your Atlassian developer account

### Build, Typecheck & Test
```bash
npm install
npm --prefix static/syncmind-ui install

npm run typecheck                              # TypeScript check (root)
npm test                                       # Run all 90 Vitest tests (6 test suites)
npm run build:ui                               # Build Custom UI into static/syncmind-ui/dist
node tests/e2e/syncmind-ux-onboarding.e2e.mjs --dry-run
forge lint --non-interactive                   # Validate Forge manifest & handlers
```

### Deploy & Verify *Runs on Atlassian* Eligibility
```bash
forge deploy -e production --non-interactive
forge eligibility -e production --non-interactive
forge install -e production --product jira --site <your-site>.atlassian.net
# Optional: enable Confluence ADR Spec Anchor
forge install -e production --product confluence --site <your-site>.atlassian.net
```

---

## Documentation
- **[JUDGES.md](./JUDGES.md)** — 30-second interactive walkthrough, public Forge Distribution Sharing install link, and Atlassian Admin `rovo:mcp` enablement.
- **[DEVPOST_SUBMISSION.md](./DEVPOST_SUBMISSION.md)** — Full Codegeist 2026 project overview, technical architecture, and challenges solved.
- **[docs/PRD.md](./docs/PRD.md)** — Complete Phase A & Phase B specification mapped 1-to-1 to test cases (`PRD-ONB-01..07`, `PRD-CMP-01..07`, `PRD-CLR-01..04`).
- **[docs/syncmind-mcp-client/SKILL.md](./docs/syncmind-mcp-client/SKILL.md)** — External IDE client skill for Cursor, Claude Code, Antigravity, and VS Code.
