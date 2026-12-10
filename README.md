# SyncMind — Cross-Agent Working Memory, Spec-Drift Guard & Verification for Jira & Confluence

![Runs on Atlassian](https://img.shields.io/badge/Forge-Runs%20on%20Atlassian%20Eligible-1F845A?style=flat-square)
![LLM Cost](https://img.shields.io/badge/Forge%20LLM%20Cost-%240%20%28Zero%20Egress%29-0C66E4?style=flat-square)
![Tests](https://img.shields.io/badge/Vitest-87%2F87%20Passing-216E4E?style=flat-square)
![Runtime](https://img.shields.io/badge/Forge%20Runtime-nodejs22.x%20%28arm64%29-44546F?style=flat-square)

**SyncMind** is a native **Atlassian Forge** app built for **Codegeist 2026** (*"Build with context. Ship with confidence."*) that gives external AI coding agents (**Cursor**, **Claude Code**, **Antigravity**, **VS Code**), **Rovo Agents**, and human reviewers a shared, deterministic working memory, cooperative lock manager, live spec-drift guard, and Acceptance Criteria verification kernel across Jira and Confluence — at **$0 Forge LLM cost** and **zero external network egress** (*Runs on Atlassian* eligible).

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

## Live Product Tour (Production Jira & Confluence)

| 1-Click IDE Onboarding (`SyncMind Control Plane`) | Moment 1 Inline Composer & 11-Rule Secret Guard |
|---|---|
| ![SyncMind Control Plane & 1-Click IDE Onboarding](./submission-assets/screenshots/01-control-plane-onboarding.png) | ![Live Jira Issue Panel & 11-Rule Secret Guard](./submission-assets/screenshots/02-jira-panel-secret-guard.png) |
| **Live MCP Sync & Teamwork Graph Blast-Radius Map** | **Live Confluence `DR-001` Spec-Drift Guard** |
| ![Verified ACs & Teamwork Graph Dependency Map](./submission-assets/screenshots/03-mcp-teamwork-graph.png) | ![Live Confluence Spec-Change Drift Alert](./submission-assets/screenshots/04-confluence-live-drift.png) |
| **1-Click Redacted ADF Receipt in Native Jira Comments** | **Native Jira Dark Mode (`--ds-*`) & Engine Details** |
| ![Redacted ADF Receipt Posted to Jira Comments](./submission-assets/screenshots/05-native-jira-adf-comment.png) | ![Jira Dark Mode & Expanded Engine Details](./submission-assets/screenshots/06-dark-mode-engine-details.png) |

---

## Key Capabilities

### 1. Shared Dead-End Memory & Moment 1 Inline Composer
- Record **Dead-Ends (`DO_NOT_RETRY`)**, **Decisions / Contracts**, and **AC Verification Evidence** directly inside Jira's Issue Panel (`+ Dead-End`, `+ Decision`, `+ Evidence`) or via Forge `rovo:mcp` from any coding IDE.
- **11-Rule Live Secret Guard** (`src/kernel/redactor.ts`): Detects and redacts Atlassian API tokens (`ATATT3x...`), JWTs, AWS/GitHub/GitLab/Slack/provider keys, `Authorization` headers, URL credentials, KV secrets, and PEM private keys — showing a live preview badge in the UI and scrubbing payloads before `@forge/kvs` or Jira comments.
- **Clause-Level Polarity Conflict Guard** (`src/kernel/memory.ts`): Flags contradictory directives on the same `(symbol, scope)` across negation and antonym pairs, surfaces an inline side-by-side resolution card (`Keep New` / `Keep Existing` / `Invalidate Both`), and strictly blocks non-`NEGATIVE_KNOWLEDGE` writes from overriding `DO_NOT_RETRY` guardrails.

### 2. 1-Click IDE Onboarding via Forge `rovo:mcp`
- Exposes 5 stateful tools over SyncMind's custom Forge `rovo:mcp` endpoint:
  ```text
  https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c
  ```
  Tools: `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop`.
- Built-in **1-Click Onboarding Hub** in `SyncMind Control Plane`:
  - **Cursor** (`cursor://anysphere.cursor-deeplink/mcp/install?...` + `.cursor/mcp.json`)
  - **VS Code** (`vscode:mcp/install?...` + `.vscode/mcp.json`)
  - **Claude Code** (`claude mcp add --transport http syncmind ...` + `.mcp.json`)
  - **Antigravity (`agy`)** (`agy mcp add syncmind ...` + `mcp_config.json`)
  - Direct **Atlassian Admin MCP shortcut** (`admin.atlassian.com`) + 1-click `.cursorrules` and `CLAUDE.md` rule copy.

### 3. Live Spec-Drift Guard & Teamwork Graph Dependency Map
- **3-Component Vector Clocks `(J, C, A)`** (`src/kernel/vector-clock.ts`): Tracks Jira AC/status updates (`J`, via `avi:jira:updated:issue`), linked Confluence ADR updates (`C`, via `avi:confluence:updated:page` + `syncmind-spec-meta` Content Property), and agent checkpoints (`A`).
- **Live Teamwork Graph** (`src/integrations/atlassian.ts`): Executes ARI-keyed `jiraSpaceWorkItems` and `confluencePageContributors` queries via `api.asUser().requestTeamworkGraph(...)` (with null-safe Jira REST link expansion fallback) to power the interactive **Linked Tickets Map** (`BlastRadiusSvg.tsx`) and 1–2 hop sibling-ticket collision detection.

### 4. Shadow Audit Receipts, Native Jira ADF Comments & Reopen Autopsies
- **Deterministic Confidence Receipts** (`src/kernel/contracts.ts`): Computes `PASS | DRIFT | BLOCKED` and weighted AC coverage (`0%–100%`) at **$0 LLM cost**.
- **Rovo Shadow Reviewer** (`rovo:agent` + `rovo:skill` `skills/syncmind-audit/SKILL.md`): Audits receipts against Jira ACs and Confluence ADRs inside Atlassian's native Rovo experience.
- **1-Click Jira Comment Publishing**: Posts a secret-scrubbed **Atlassian Document Format (ADF)** Confidence Receipt directly to `/rest/api/3/issue/{issueKey}/comment` (gated on `ADD_COMMENTS`).
- **3-Lane Reopen Autopsy** (`src/kernel/autopsy.ts`): Automatically attributes `Done → Reopened` regressions across `INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, and `EVIDENCE_CONTRACT_GAP`.
- **Atlassian-Native UI (Light & Dark Mode)**: Built with `@atlaskit/tokens`, `--ds-*` tokens, `view.theme.enable()`, plain-English 5-second clarity primary surfaces, clickable **Project Risk Heatmap** cards, visual **Agent Handoff Timeline**, and collapsed-by-default **Engine Details**.

---

<details>
<summary><strong>Under the Hood: Pure-TS Kernel, Storage Concurrency & Forge Manifest</strong></summary>

- **Deterministic Kernel (`src/kernel/`):**
  - `vector-clock.ts` — `(J, C, A)` clock comparison & stale-truth detection
  - `memory.ts` — Bi-temporal reconciliation (`ADD | UPDATE | INVALIDATE | CONFLICT | NOOP`), clause-level polarity & antonym detection, `DO_NOT_RETRY` immutability
  - `retrieval.ts`, `lens.ts`, `toon.ts` — BM25 + Reciprocal Rank Fusion over 1–2 hop neighbors, strict 4-tier token-budget packing (Tier-1 `DO_NOT_RETRY` protected), and **TOON** tabular compression (`~70–83%` token savings)
  - `lease.ts` — Cooperative advisory lease validation (TTL 30–7200s, hijack & expiry guards)
  - `contracts.ts` & `autopsy.ts` — Sibling-ticket contract collision detection, Confidence Receipts, 3-lane reopen attribution
  - `redactor.ts` — 11-rule secret redaction across nested objects and strings
- **Storage & Concurrency (`src/storage/kvs-store.ts`):**
  - Sharded per-issue `@forge/kvs` keys (`sm:issue:{key}`, `idx:{project}:{key}`) with `FAIL_IF_EXISTS` lock CAS (`sm:lock:*`), atomic single-winner stale-lock reaping (`sm:lock-reap:*`), bounded OCC retries, and 7-stage `<= 240 KiB` compaction preserving active `DO_NOT_RETRY` guardrails.
- **Fail-Closed Security (`src/integrations/atlassian.ts`, `src/handlers/`):**
  - Enforces `/rest/api/3/mypermissions` via `api.asUser()` (`BROWSE_PROJECTS`, `EDIT_ISSUES`, `ADD_COMMENTS`); `api.asApp()` is strictly isolated to platform triggers.
  - Degrades cleanly when Confluence is not installed (`compatibility.confluence.required: false`).
- **Forge Modules (`manifest.yml`):**
  - `rovo:mcp` (`syncmind-mcp-server`), `rovo:agent` (`syncmind-shadow-reviewer`), `rovo:skill` (`syncmind-audit`)
  - `trigger`: `avi:jira:updated:issue` (`ignoreSelf: true`), `avi:confluence:updated:page`
  - `jira:issueContext` & `confluence:contentBylineItem` (native UI Kit 2)
  - `jira:issuePanel`, `jira:projectPage`, `jira:globalPage` (Vite + React Custom UI)

</details>

---

## Repository Structure

```text
├── manifest.yml                      # Forge modules, scopes, Rovo MCP/Agent/Skill & triggers
├── src/
│   ├── kernel/                       # Pure-TS deterministic memory, vector clocks, BM25/TOON, redactor
│   ├── service/                      # SyncMindService orchestration + 4-Step interactive sandbox
│   ├── storage/                      # Sharded @forge/kvs repository with FAIL_IF_EXISTS lock CAS
│   ├── integrations/                 # Jira REST v3, Confluence Properties & Teamwork Graph client
│   ├── handlers/                     # Rovo/MCP actions, UI resolvers & platform triggers
│   └── frontend/                     # Native UI Kit 2 (jira-context.tsx, confluence-byline.tsx)
├── static/syncmind-ui/               # Custom UI (React + Vite + @atlaskit/tokens + motion)
├── skills/syncmind-audit/            # Rovo Skill instructions (SKILL.md)
├── docs/
│   ├── PRD.md                        # Phase A & Phase B PRD with 18 checkable ACs
│   └── syncmind-mcp-client/SKILL.md  # External IDE agent MCP protocol skill
├── tests/                            # 87 Vitest unit, integration, regression & adversarial tests + E2E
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
npm test                                       # Run all 87 Vitest tests (6 test suites)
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
- **[JUDGES.md](./JUDGES.md)** — 30-second interactive walkthrough, Forge Distribution Sharing install steps, and Atlassian Admin `rovo:mcp` enablement.
- **[DEVPOST_SUBMISSION.md](./DEVPOST_SUBMISSION.md)** — Full Codegeist 2026 project overview, technical architecture, and challenges solved.
- **[docs/PRD.md](./docs/PRD.md)** — Complete Phase A & Phase B specification mapped 1-to-1 to test cases (`PRD-ONB-01..07`, `PRD-CMP-01..07`, `PRD-CLR-01..04`).
- **[docs/syncmind-mcp-client/SKILL.md](./docs/syncmind-mcp-client/SKILL.md)** — External IDE client skill for Cursor, Claude Code, Antigravity, and VS Code.
