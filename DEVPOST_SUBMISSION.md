# SyncMind — Devpost Submission (Codegeist 2026)

- **App Name:** SyncMind (`production [3.0.0]`)
- **Tagline:** Cross-agent stateful working memory, cooperative locks, and deterministic Acceptance Criteria verification inside Atlassian Forge (`$0` LLM cost, *Runs on Atlassian* eligible).
- **Primary Category:** **Apps for Software Teams**
- **Bonus Track Highlights:**
  - **Best App with Atlassian MCP** (`rovo:mcp` server at `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` exposing 5 stateful tools to Cursor, Claude Code, Antigravity, and VS Code)
  - **Best Agents / Rovo** (`rovo:agent` `SyncMind Shadow Reviewer` + `rovo:skill` `syncmind-audit`)
  - **Best Teamwork Graph Integration** (`api.asUser().requestTeamworkGraph(...)` enriching Jira issue/ADR links with `jiraSpaceWorkItems` and `confluencePageContributors` + Jira REST fallback)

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

1. **Shared Dead-End Memory (`DO_NOT_RETRY` + 11-Rule Secret Guard)**
   - External IDE agents call `syncmind-preflight`, `syncmind-acquire-lease`, and `syncmind-checkpoint` via SyncMind's Forge `rovo:mcp` server (`https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`), or humans record entries directly inside Jira's Issue Panel (`Checklist & Actions` -> `+ Dead-End`, `+ Decision`, `+ Evidence`).
   - Failed approaches are normalized and reconciled (`ADD | UPDATE | INVALIDATE | CONFLICT | NOOP`) as permanent `DO_NOT_RETRY` guardrails with bi-temporal history (`valid_at` / `invalid_at`).
   - **Zero-trust secret scrubbing:** Before any payload touches `@forge/kvs` or Jira comments, SyncMind scrubs Atlassian `ATATT3x...` tokens, JWTs, AWS/GitHub/GitLab/Slack keys, PEM private keys, `Authorization` headers, and embedded URL credentials.
   - Cooperative advisory leases (`900s` TTL) with `FAIL_IF_EXISTS` lock CAS prevent two agents from overwriting the same ticket simultaneously, while sibling-ticket contract collision detection (`*-100` vs `*-101`) flags conflicting `CONTRACT` atoms across 1–2 hops.

2. **Mid-Flight Drift Guard (`(J, C, A)` Vector Clocks)**
   - SyncMind maintains a 3-component vector clock `(J, C, A)` per issue: `J` increments on Jira AC/status events (`avi:jira:updated:issue`), `C` increments on linked Confluence ADR updates (`avi:confluence:updated:page` hashing `pageId + version + title` via the `syncmind-spec-meta` Content Property on every published Confluence version bump), and `A` increments on agent checkpoints.
   - If an agent checkpoints or submits evidence with an `observedClock` behind `(J, C)`, SyncMind immediately flags `STALE_JIRA` / `STALE_CONFLUENCE` drift and surfaces it in the collapsible **Live Spec-Change Guard**.
   - When a `Done` ticket transitions back to `Reopened`, SyncMind automatically generates a **3-Lane Reopen Autopsy** across `INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, and `EVIDENCE_CONTRACT_GAP`.

3. **Deterministic Shadow Audit Receipt (`PASS | DRIFT | BLOCKED`) & Clean Native Jira ADF Comments**
   - `SyncMind Shadow Reviewer` (`rovo:agent` + `skills/syncmind-audit`) and the in-Jira **Run Shadow Audit** button compute a deterministic **Confidence Receipt** mapping every extracted Jira Acceptance Criterion to submitted evidence (`syncmind-submit-evidence`), enforcing strict server-side monotonicity (`BLOCKED > DRIFT > UNAUDITED > PASS`) so no caller or LLM can downgrade a deterministic failure or clear unresolved drift flags.
   - One-click **Post Receipt to Jira Comment** publishes a clean, secret-scrubbed native Atlassian Document Format (ADF) verification summary straight to Jira Comments, alongside **Copy PR Receipt Markdown**.

---

## How We Built It

- **100% Native Atlassian Forge (`nodejs22.x`) — *Runs on Atlassian* Eligible:** Zero external servers, zero external network egress, and **$0 LLM cost** inside Forge (the caller's IDE or Rovo supplies reasoning; SyncMind runs pure-TypeScript deterministic algorithms backed by 90 Vitest tests and 18 E2E checks).
- **MCP + Rovo + Triggers (`manifest.yml`):**
  - `rovo:mcp` (`syncmind-mcp-server` -> `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`) with 5 tools: `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop`.
  - `rovo:agent` (`SyncMind Shadow Reviewer`) + `rovo:skill` (`syncmind-audit`) + `syncmind-write-verdict` / `syncmind-flag-drift` actions.
  - Platform triggers `avi:jira:updated:issue` (`ignoreSelf: true`) and `avi:confluence:updated:page`.
- **Sharded `@forge/kvs` + Role-Budgeted Context Pruning:** Per-issue sharded keys (`<= 240 KiB`), `kvs.transact()` batches (`<= 25` ops) with `FAIL_IF_EXISTS` lock CAS, BM25 + RRF ranking over 1–2 hop neighbors, and **TOON** tabular encoding for role-budgeted lenses (`implementer`, `model_handoff`, `human_reviewer`, `pm_drift` — e.g. pruning `1,871` raw issue-memory tokens down to `294` compiled tokens, an `~84%` payload reduction, in the `human_reviewer` lens).
- **Teamwork Graph + Fail-Closed Authz:** Enriches Jira issue/ADR links with `jiraSpaceWorkItems` and `confluencePageContributors` via `api.asUser().requestTeamworkGraph(...)` (with Jira REST link expansion fallback), strict `/rest/api/3/mypermissions` checks (`api.asUser()` on all user paths), least-privilege Forge scopes, and graceful degradation when Confluence is absent (`compatibility.confluence.required: false`).
- **Minimalist Tactile Hybrid Forge UI (Light & Dark Mode):** Native UI Kit 2 (`jira:issueContext`, `confluence:contentBylineItem` with `dynamicProperties`) + Vite/React Custom UI (`jira:issuePanel`, `jira:projectPage`, `jira:globalPage`) using `view.theme.enable()`, `@atlaskit/tokens` (`--ds-*`), frosted **`Connect IDE / Agent`** & **`Start 30s Tour`** slide-over drawer, clickable **Project Risk Heatmap**, and 3 focused Issue Panel tabs (**`Checklist & Actions`**, **`Memory & Handoffs`**, **`Dependencies & Reopen`**).

---

## Challenges We Ran Into

1. **Live Teamwork Graph GraphQL Discovery:** Our initial GraphQL field assumptions had to be reconciled against the live Atlassian Teamwork Graph schema (`jiraSpaceWorkItems` instead of `jiraWorkItem`, `summary` on `JiraWorkItem`, and `[company]_[operation]` query naming). Fixing this unlocked live `HTTP 200` `twgUsed: true` responses on our Forge site, enriching the interactive **Linked Tickets Map** with human contributor display names.
2. **Sharded `@forge/kvs` Limits & Concurrent Lock Races:** Keeping per-key documents under `240 KiB` and transaction batches under `25` operations while ensuring two parallel IDE agents cannot race a cooperative lease required sharded `idx:<projectKey>:<issueKey>` index keys plus `FAIL_IF_EXISTS` lock CAS and atomic single-winner stale-lock reaping.
3. **Cold-Start Safety Across Arbitrary Judge Sites:** Ensuring `jira:globalPage` never assumes a hardcoded `'SYNC'` space meant adding `/rest/api/3/project/search` auto-discovery (`getAccessibleProjects`) and site-level `runSandboxSimulation` authz so the **4-Step Tour** works in 1 click even on a brand-new 0-space site.
4. **Dual-Install `rovo:mcp` Platform Caveat:** When both Jira and Confluence are connected to a Forge app on a test site, toggling `Expose tools to MCP-compatible apps` in `admin.atlassian.com` can hit a platform restriction unless Confluence is temporarily uninstalled while enabling MCP, then reinstalled.

---

## Judge Quickstart

1. **Install SyncMind in 1 Click (Jira + optional Confluence):**
   [Public Forge Distribution Sharing Install Link](https://developer.atlassian.com/console/install/e92f7179-53ac-43b6-b9e4-09f1a379474c?signature=AYABeK17ovy0HFTZtbsFGg8fAYUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBymoM85Jz4Bu2M%2Fs%2BQBIBJgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIZGQcR4rNpMaG8pWgIBEIA72qRhMAO44LC1k47%2B3JWLhPM7BrHTErdYkmfCDKLRJBver1KzQyyLUthg79Q53X3SvBARWHgrwbQVFFUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGR2yszIYnOqibVivrPj319AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMffPk8Z8rqE2wWdpBAgEQgDvjKqtZhB7Nuw939RwQQMYI41cIyPMaS2NOhKMM%2FsRZpGQa29JjHPak95TMVMcP1mBCvgMTTclSMVoyzgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbZK2QiAUKMwlZ3lJTJztnAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxf%2FZ9W15YA8jkg2AMCARCAOwNdnYlYWAtRM5rE%2BaGdJ8FfwSVZQQxzjQH6PCcO%2BwZblZceX8zyGbVX%2BRY4oYX5hTHpvo5DieUE%2BnDiAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIjq3OUL61GNS4sZ2NEo%2BlD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIUCJS4RNGv3kiNq6jqJlKrPjpKYWpLc2Fz1PJloibUfh0s6PpG9OTA%2FqclAJycG7m8OEi5FMHp%2BU%2BQnMkZL8lzLec%3D&product=jira&product=confluence)
2. Open **Apps -> SyncMind Control Plane** in Jira, inspect the **Project Risk Heatmap** & **Linked Tickets Map**, and click **`?` / `Start 30s Tour`** (or **`Connect IDE / Agent`** -> **`4-Step Tour`**) to run the live 4-step sandbox simulation (zero setup required; supports Light and Dark Mode).
3. Open any Jira issue (`SyncMind Working Memory & Audit` / `SyncMind Memory`) to explore **`Checklist & Actions`**, **`Memory & Handoffs`**, and **`Dependencies & Reopen`**, run **Shadow Audit**, post a clean native ADF comment, **Preview Autopsy**, and **Copy PR Receipt Markdown**.
4. *(Optional MCP setup)* Enable `SyncMind` (`syncmind-mcp-server`) in `admin.atlassian.com -> Apps -> Sites -> [Your Site] -> Connected apps` (see [JUDGES.md](./JUDGES.md) for the dual-install Confluence toggle note) and connect your IDE via the **`Connect IDE / Agent`** slide-over drawer to `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`.
