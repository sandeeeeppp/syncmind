# SyncMind — Cross-Agent Stateful Working Memory & Contract Kernel

**SyncMind** is an Atlassian Forge (`nodejs22.x`, `v3.5.0+` / `production [2.0.0]`) app built for **Codegeist 2026** (*"Build with context. Ship with confidence."*) that gives external AI coding agents (Cursor, Claude Code, Antigravity), Rovo Agents, and human reviewers a shared, deterministic working memory, cooperative advisory lease lock, and AC-to-Evidence verification kernel across Jira and Confluence — at **$0 LLM cost** and **zero external egress** (*Runs on Atlassian* eligible).

## Why SyncMind?

Modern AI-assisted teams lose hours every day when switching between models/IDEs mid-ticket, overwriting sibling contracts across linked tickets, missing silent Jira Acceptance Criteria or Confluence ADR edits mid-implementation, or reopening "Done" tickets without knowing why.

SyncMind turns Jira + Confluence + Teamwork Graph + `@forge/kvs` into an authoritative **3-way Context Control Plane**:

![SyncMind Architecture](./submission-assets/architecture.svg)

### 30-Second Overview (3 Core Value Props)
1. **Shared Dead-End Memory:** Failed approaches stay pinned as permanent `DO_NOT_RETRY` guardrails across Cursor, Claude Code, Antigravity, and Rovo, while cooperative locks prevent parallel overwrites and leaked tokens are scrubbed before persistence.
2. **Mid-Flight Drift Guard:** Separate `(J, C, A)` clocks catch silent Jira Acceptance Criteria or linked Confluence spec edits mid-implementation and alert on sibling-ticket contract conflicts.
3. **Shadow Audit Receipt:** Rovo (`SyncMind Shadow Reviewer`) and in-Jira audit checks map every AC ID to concrete test/artifact evidence (`PASS | DRIFT | BLOCKED`) with 1-click **PR Receipt Markdown** and automatic **3-Lane Reopen Autopsies**.

<details>
<summary><strong>Under the Hood: Pure-TS Kernel & Forge Internals (src/)</strong></summary>

- **Pure-TS Kernel (`src/kernel/`)**
  - **3-Component Vector Clocks `(J, C, A)`** (`vector-clock.ts`): Separately tracks Jira AC/status epoch (`J`), Confluence ADR version (`C`), and Agent checkpoint epoch (`A`) to detect stale specs before or during implementation.
  - **Bi-Temporal Memory & Mem0-Style Deterministic Reconciliation** (`memory.ts`): Normalizes `(symbol, scope)` + token-Jaccard similarity to emit `ADD | UPDATE | INVALIDATE | NOOP` with `valid_at` / `invalid_at` / `ingested_at` point-in-time queries (`queryMemoryAt`), while preserving `NEGATIVE_KNOWLEDGE` (`DO_NOT_RETRY` guardrails) across agent handoffs.
  - **Pure-TS BM25 + RRF + Letta Core/Archival Paging** (`retrieval.ts`, `lens.ts`): Compiles role-budgeted lenses (`implementer`, `model_handoff`, `human_reviewer`, `pm_drift`) over the issue + 1–2 hop neighbor slice, reports exact token savings (`Raw -> Compiled tok`), and applies **TOON** (`toon.ts`) compression for uniform tabular arrays (`>= 2` rows).
  - **Cooperative Advisory Leases & Agent Passports** (`lease.ts`, `kvs-store.ts`): `kvs.transact()` (chunked `<= 25` ops/batch) + read-after-write verification over sharded `@forge/kvs` keys (`idx:${projectKey}:${issueKey}`, `< 240 KiB` per key, zero monolithic hot keys).
  - **Sibling-Ticket Contract Collision Detection & AC Confidence Receipts** (`contracts.ts`): Detects conflicting active `CONTRACT`/`DECISION` atoms, overlapping active leases, or `BLOCKED`/`DRIFT` sibling tickets across 1–2 hops, and computes deterministic `PASS | DRIFT | BLOCKED` Confidence Receipts.
  - **3-Lane Reopen Autopsy** (`autopsy.ts`): Automatically attributes `Done -> Reopened` transitions across `INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, and `EVIDENCE_CONTRACT_GAP`.
  - **Secret Redaction Before Persistence** (`redactor.ts`): Redacts Atlassian tokens, JWTs, AWS/GitHub/provider keys, auth headers, PEM blocks, and embedded URL credentials before writing to KVS.

- **Cross-Product Integrations & Security (`src/integrations/`, `src/handlers/`)**
  - **Fail-Closed Authz**: `/rest/api/3/mypermissions` verified via `api.asUser()`; read-only `BROWSE_PROJECTS` viewers receive non-mutating previews without writing to KVS; `EDIT_ISSUES` enforced on mutations; `api.asUser()` enforced across all user-invoked Jira, TWG, and Confluence calls (`api.asApp()` strictly isolated to platform triggers).
  - **Cross-Product Jira <-> Confluence Sync**: Bridges Jira and Confluence Forge KVS partitions cleanly via Confluence Content Properties (`syncmind-spec-meta` and `syncmind-adr-link-state`), degrading gracefully when Confluence is absent.
  - **Teamwork Graph + REST Fallback**: Queries ARI-keyed `jiraSpaceWorkItems` and curated `confluencePageContributors` via `api.asUser().requestTeamworkGraph(...)` (using `[company]_[operation]` operation names) with null-safe Jira REST link expansion fallback.

- **Forge Modules (`manifest.yml`)**
  - `rovo:mcp` (`SyncMind Memory MCP` at `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`): `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop` (plus `docs/syncmind-mcp-client/SKILL.md`).
  - `rovo:agent` (`SyncMind Shadow Reviewer`) + `rovo:skill` (`skills/syncmind-audit/SKILL.md`).
  - `trigger`: `avi:jira:updated:issue` (`ignoreSelf: true`) & `avi:confluence:updated:page`.
  - **Hybrid Forge UI + Jira Dark Mode**: Native UI Kit 2 (`jira:issueContext`, `confluence:contentBylineItem` with `dynamicProperties`) + Vite/React Custom UI (`jira:issuePanel`, `jira:projectPage`, `jira:globalPage`) using `view.theme.enable()` + `--ds-*` design tokens and **1-Click 4-Step Interactive Demo**.

</details>

## Scripts & Verification

```bash
npm install
npm --prefix static/syncmind-ui install
npm run typecheck                           # TypeScript check (root)
npm test                                    # Run Vitest unit & integration suite
npm run build:ui                            # Typecheck + build Custom UI (static/syncmind-ui/dist)
forge lint --non-interactive                # Validate Forge manifest & handlers
forge eligibility -e production --non-interactive
forge deploy -e production --non-interactive
```

See [JUDGES.md](./JUDGES.md) for the 30-second interactive walkthrough, Forge Distribution Sharing link setup, and Atlassian Admin `rovo:mcp` enablement steps. See [DEVPOST_SUBMISSION.md](./DEVPOST_SUBMISSION.md) and [DEMO_SCRIPT_3MIN.md](./DEMO_SCRIPT_3MIN.md) for Codegeist 2026 submission and demo walkthrough details.
