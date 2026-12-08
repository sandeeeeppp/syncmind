# SyncMind — Devpost Submission Draft (Codegeist 2026)

- **App Name:** SyncMind
- **Tagline:** Cross-agent stateful working memory, cooperative locks, and deterministic Acceptance Criteria verification inside Atlassian Forge (`$0` LLM cost, *Runs on Atlassian* eligible).
- **Primary Category:** **Apps for Software Teams**
- **Bonus Track Highlights:**
  - **Best App with Atlassian MCP** (`rovo:mcp` server at `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` exposing 5 stateful tools to Cursor, Claude Code, and Antigravity)
  - **Best Agents / Rovo** (`rovo:agent` `SyncMind Shadow Reviewer` + `rovo:skill` `syncmind-audit`)
  - **Best Teamwork Graph Integration** (`api.asUser().requestTeamworkGraph(...)` with `jiraSpaceWorkItems` and `confluencePageContributors` + Jira REST fallback)

---

## Inspiration

Software teams switch AI coding assistants mid-ticket every day: a developer starts in **Cursor**, hands off to **Claude Code** or **Antigravity**, while a PM edits Jira Acceptance Criteria or a Confluence ADR in parallel, and a reviewer inspects the PR with **Rovo**.

Every tool transition breaks continuity:
1. **Repeated Dead-Ends:** The second agent wastes cycles retrying the exact broken path the first agent already disproved.
2. **Silent Spec Drift:** PMs update Jira Acceptance Criteria or a Confluence ADR while an agent is mid-implementation, leaving code verified against stale requirements.
3. **Unverifiable "Tests Pass" Prose:** Teams lack a deterministic audit trail linking every Jira AC to concrete test/artifact evidence before merge—and when a `Done` ticket reopens, nobody knows why.

We built **SyncMind** so Jira, Confluence, Teamwork Graph, and `@forge/kvs` act as the **authoritative, deterministic working memory** shared across every IDE agent, Rovo Agent, and human reviewer.

---

## What It Does

1. **Shared Dead-End Memory (`DO_NOT_RETRY` + Secret Redaction)**
   - External IDE agents call `syncmind-preflight`, `syncmind-acquire-lease`, and `syncmind-checkpoint` via SyncMind's Forge `rovo:mcp` server (`https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`).
   - Failed approaches are normalized and reconciled (`ADD | UPDATE | INVALIDATE | NOOP`) as permanent `DO_NOT_RETRY` guardrails with bi-temporal history (`valid_at` / `invalid_at`).
   - **Zero-trust secret scrubbing:** Before any payload touches `@forge/kvs`, SyncMind scrubs Atlassian `ATATT3x...` tokens, JWTs, AWS keys, PEM private keys, auth headers, and embedded URL credentials.
   - Cooperative advisory leases (`900s` TTL) with read-after-write verification prevent two agents from overwriting the same ticket simultaneously, while sibling-ticket contract collision detection (`*-100` vs `*-101`) flags conflicting `CONTRACT` atoms across 1–2 hops.

2. **Mid-Flight Drift Guard (`(J, C, A)` Vector Clocks)**
   - SyncMind maintains a 3-component vector clock `(J, C, A)` per issue: `J` increments on Jira AC/status events (`avi:jira:updated:issue`), `C` increments on linked Confluence ADR updates (`avi:confluence:updated:page` + `syncmind-spec-meta` Content Property), and `A` increments on agent checkpoints.
   - If an agent checkpoints or submits evidence with an `observedClock` behind `(J, C)`, SyncMind immediately flags `STALE_JIRA` / `STALE_CONFLUENCE` drift.
   - When a `Done` ticket transitions back to `Reopened`, SyncMind automatically generates a **3-Lane Reopen Autopsy** across `INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, and `EVIDENCE_CONTRACT_GAP`.

3. **Shadow Audit Receipt (`PASS | DRIFT | BLOCKED`)**
   - `SyncMind Shadow Reviewer` (`rovo:agent` + `skills/syncmind-audit`) and the in-Jira **Run Shadow Audit** button compute a deterministic **Confidence Receipt** mapping every extracted Jira Acceptance Criterion to submitted evidence (`syncmind-submit-evidence`), producing `PASS`, `DRIFT`, or `BLOCKED` plus a one-click **Copy PR Receipt Markdown** summary.

---

## How We Built It

- **100% Native Atlassian Forge (`nodejs22.x`) — *Runs on Atlassian* Eligible:** Zero external servers, zero external network egress, and **$0 LLM cost** inside Forge (the caller's IDE or Rovo supplies reasoning; SyncMind runs pure-TypeScript deterministic algorithms).
- **MCP + Rovo + Triggers (`manifest.yml`):**
  - `rovo:mcp` (`syncmind-mcp-server` -> `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`) with 5 tools: `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop`.
  - `rovo:agent` (`SyncMind Shadow Reviewer`) + `rovo:skill` (`syncmind-audit`) + `syncmind-write-verdict` / `syncmind-flag-drift` actions.
  - Platform triggers `avi:jira:updated:issue` (`ignoreSelf: true`) and `avi:confluence:updated:page`.
- **Sharded `@forge/kvs` + Role-Budgeted Context Compression:** Per-issue sharded keys (`< 240 KiB`), `kvs.transact()` batches (`<= 25` ops) with read-after-write conflict detection, BM25 + RRF ranking over 1–2 hop neighbors, and **TOON** tabular encoding for token-budgeted role lenses (`implementer`, `model_handoff`, `human_reviewer`, `pm_drift`).
- **Teamwork Graph + Fail-Closed Authz:** ARI-keyed `api.asUser().requestTeamworkGraph(...)` queries (`syncmind_spaceWorkItems`, `syncmind_pageContributors`) with Jira REST link expansion fallback, strict `/rest/api/3/mypermissions` checks (`api.asUser()` on all user paths), and graceful degradation when Confluence is absent (`compatibility.confluence.required: false`).
- **Hybrid Forge UI + Jira Dark Mode:** Native UI Kit 2 (`jira:issueContext`, `confluence:contentBylineItem` with `dynamicProperties`) + Vite/React Custom UI (`jira:issuePanel`, `jira:projectPage`, `jira:globalPage`) using `view.theme.enable()` and `--ds-*` design tokens.

---

## Challenges We Ran Into

1. **Live Teamwork Graph GraphQL Discovery:** Our initial GraphQL field assumptions had to be reconciled against the live Atlassian Teamwork Graph schema (`jiraSpaceWorkItems` instead of `jiraWorkItem`, `summary` on `JiraWorkItem`, and `[company]_[operation]` query naming). Fixing this unlocked live `HTTP 200` `twgUsed: true` responses on our Forge site.
2. **Sharded `@forge/kvs` Limits & Read-After-Write Races:** Keeping per-key documents under `240 KiB` and transaction batches under `25` operations while ensuring two parallel IDE agents cannot race a cooperative lease required sharded `idx:<projectKey>:<issueKey>` index keys plus deterministic read-after-write verification.
3. **Cold-Start Safety Across Arbitrary Judge Sites:** Ensuring `jira:globalPage` never assumes a hardcoded `'SYNC'` space meant adding `/rest/api/3/project/search` auto-discovery (`getAccessibleProjects`) and site-level `runSandboxSimulation` authz so the **4-Step Interactive Demo** works in 1 click even on a brand-new 0-space site.
4. **Dual-Install `rovo:mcp` Platform Caveat:** When both Jira and Confluence are connected to a Forge app on a test site, toggling `Expose tools to MCP-compatible apps` in `admin.atlassian.com` can hit a platform restriction unless Confluence is temporarily uninstalled while enabling MCP, then reinstalled.

---

## Judge Quickstart

1. Install SyncMind via the public Forge **Sharing** install link *(copy your external install URL from Developer Console -> Distribution: `https://developer.atlassian.com/console/myapps/e92f7179-53ac-43b6-b9e4-09f1a379474c/manage/distribution`)*.
2. Open **Apps -> SyncMind Control Plane** in Jira and click **Run 4-Step Demo** (zero setup required; works in both Light and Dark Mode).
3. Open any Jira issue (`SyncMind Working Memory & Audit` / `SyncMind Memory`) to run **Shadow Audit**, **Preview Autopsy**, and **Copy PR Receipt Markdown**.
4. *(Optional MCP setup)* Enable `SyncMind` (`syncmind-mcp-server`) in `admin.atlassian.com -> Apps -> Sites -> [Your Site] -> Connected apps` (see [JUDGES.md](./JUDGES.md) for the dual-install Confluence toggle note) and connect your IDE to `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`.
