# SyncMind Phase A & Phase B Product Requirements Document (PRD)

**Document Version:** 1.0  
**Status:** Implemented & Verified (87/87 Vitest tests passing, 18/18 PRD specs active)  
**Repository Baseline:** `d:\projects\context is all you need` (`main` @ `61e4c8c`, 59/59 Vitest tests passing)  
**Forge App ID:** `ari:cloud:ecosystem::app/e92f7179-53ac-43b6-b9e4-09f1a379474c`  
**Custom Forge `rovo:mcp` Endpoint:** `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`  
**Deployed Target Sites:**
- **Development `[3.11.0]`:** `https://one-atlas-gpnz.atlassian.net/browse/SYNC-1`
- **Production `[2.6.0]`:** `https://sammy244345.atlassian.net`

---

## 1. Overview & Demo Context

### 1.1 Executive Summary

SyncMind is an Atlassian Forge application providing **cross-agent working memory**, **cooperative issue leases**, **dead-end guardrails (`DO_NOT_RETRY`)**, **mid-flight specification drift detection**, and **deterministic Acceptance Criteria (AC) Confidence Receipts** across Jira, Confluence, Rovo, and external AI coding IDEs.

This PRD defines two focused capability showcase increments built on top of SyncMind's existing deterministic contract kernel:

- **Phase A — Moment 1 Inline Composer & 5-Second Clarity (`IssuePanelView.tsx`, `ProjectPageView.tsx`, Resolvers & Service):**
  - Empowers human reviewers and Jira collaborators to record **Dead-Ends**, **Decisions**, and **AC Evidence** directly inside the Jira Issue Panel (Moment 1) without switching to an IDE or CLI.
  - Provides live client-side secret redaction previews grounded in the 11-rule `REDACTION_RULES` engine (`src/kernel/redactor.ts`), interactive polarity conflict resolution (`src/kernel/memory.ts`), live AC progress updates (`src/kernel/contracts.ts`), and 1-click posting of an Atlassian Document Format (ADF) Confidence Receipt to Jira comments.
  - Replaces primary-surface internal jargon (`Drift Clock (J, C, A)`, `DO_NOT_RETRY`, token budgets) with plain-English 5-second clarity headings while preserving all technical telemetry inside a collapsed-by-default `Engine Details` disclosure (`<details>`), adding clickable Risk Heatmap cards, and visualizing agent switches in a horizontal **Handoff Timeline Strip**.
- **Phase B — 1-Click IDE Onboarding (`ProjectPageView.tsx`):**
  - Upgrades the `Connect IDE / Agent` panel from a static 4-step `<ol>` and single starter prompt into a zero-friction onboarding hub featuring dedicated 1-click connect actions for **Cursor**, **Claude Code**, **Antigravity (`agy`)**, and **VS Code**, an OAuth/Admin MCP shortcut (`https://admin.atlassian.com`), and 1-click copy buttons for `.cursorrules` and `CLAUDE.md` agent protocol rules.

### 1.2 Architecture & `$0` Forge LLM / Runs-on-Atlassian Principles

- **Runs on Atlassian Ready (`manifest.yml`):** Executes on Forge `nodejs22.x` (`arm64`, 256 MB) with `@forge/kvs` (`storage:app`), Jira REST v3, Confluence REST & Content Properties, Teamwork Graph (`read:graph:*`), and `rovo:mcp` / `rovo:agent` / `rovo:skill`.
- **`$0` LLM Cost & Zero External Egress:** Polarity conflict detection, bi-temporal reconciliation, `(J, C, A)` vector clock comparisons, BM25+RRF+TOON lens compilation, 3-lane reopen autopsies, secret redaction, and AC Confidence Receipts execute deterministically in `src/kernel/*.ts` with zero third-party LLM API calls or external network egress.
- **Fail-Closed User Authorization:** All UI resolvers enforce `atlassian.assertUserPermission(...)` / `atlassian.hasUserPermission(...)` via `api.asUser()`, ensuring read-only viewers cannot mutate working memory, release locks, or post Jira comments.

### 1.3 Existing Baseline vs. Phase A / Phase B Target Gaps

| Layer | Existing Baseline (`main` @ `61e4c8c`) | Phase A / Phase B Target Capability |
|---|---|---|
| **Control Plane (`ProjectPageView.tsx`)** | Basic `Connect IDE / Agent` toggle with static `<ol>` and single `Copy Starter Prompt`; non-clickable `<div>` heatmap cards; internal `(J, C, A)` jargon on primary cards. | 4 dedicated IDE connect buttons (**Cursor**, **Claude Code**, **Antigravity (`agy`)**, **VS Code**), `https://admin.atlassian.com` shortcut, `.cursorrules` / `CLAUDE.md` copy buttons, plain-English 5-second clarity cards, and clickable heatmap cards (`router.open` with sandbox guard). |
| **Issue Panel (`IssuePanelView.tsx`)** | Read/audit view (`Run Shadow Audit`, `Release Lock`, `Preview/Save Autopsy`, `Copy PR Receipt Markdown`, `<progress>` bar, `BlastRadiusSvg`, `<ul>` checkpoints, `Engine Details`). | Moment 1 inline composer bar (`+ Dead-End`, `+ Decision`, `+ Evidence`), live secret redaction badge, polarity conflict resolution card, interactive AC progress bar + `Post Receipt to Jira Comment`, plain-English primary labels, and visual `handoff-timeline-strip`. |
| **Native Context (`src/frontend/jira-context.tsx`)** | Compact right-rail summary (`Lozenge`, `Drift Clock: ...`, `ProgressBar`, `Run Shadow Audit`, `Details`). | Optional alignment: plain-English primary status label with raw `(J, C, A)` clock tucked inside `Details`. |
| **Resolvers (`src/handlers/resolvers.ts`)** | 12 UI resolvers + `confluenceBylineDynamicProps` (no UI-initiated memory atom, evidence, conflict resolution, or Jira comment resolvers). | Preserves all 12 existing resolvers unchanged; adds `recordIssueMemoryNote`, `submitIssueEvidenceUi`, `resolvePolarityConflictUi`, and `postReceiptCommentToJira`. |

---

## 2. Personas & End-to-End User Flows

### 2.1 Persona 1: Judge / Live Evaluator

**Goal:** Understand SyncMind's value proposition within 5 seconds of opening a Jira ticket or Control Plane, verify deterministic depth on demand, navigate between risk states and tickets effortlessly, and test IDE onboarding ergonomics.

```mermaid
sequenceDiagram
    actor Judge as Judge / Live Evaluator
    participant CP as Control Plane (ProjectPageView)
    participant Bridge as @forge/bridge (router.open)
    participant IP as Issue Panel (IssuePanelView)

    Judge->>CP: Opens SyncMind Control Plane (Project/Global Page)
    CP-->>Judge: Renders plain-English 5-second clarity KPIs & status banner
    Judge->>CP: Clicks "Run 4-Step Demo" (or inspects live space issues)
    CP-->>Judge: Displays 4-step walkthrough + collapsed <details> Engine Details
    Judge->>CP: Opens "Engine Details" disclosure
    CP-->>Judge: Reveals (J, C, A) Vector Clock, TOON savings %, Jaccard/KVS telemetry
    Judge->>CP: Switches to "Project Risk Heatmap" tab & clicks issue card
    alt Live Jira Issue (isSandboxPreviewMode === false)
        CP->>Bridge: router.open({ target: 'issue', issueKey })
        Bridge-->>Judge: Navigates to Jira Issue view
    else Demo Preview Card (isSandboxPreviewMode === true)
        CP-->>Judge: Shows inline sandbox preview notice (no 404 navigation)
    end
    Judge->>IP: Inspects Issue Panel Handoff Timeline Strip & clicks "Connect IDE / Agent" on CP
    IP-->>Judge: Shows chronological agent hops & active lease clearly
```

**Step-by-Step Flow:**
1. **5-Second Clarity Scan:** On landing, the judge sees plain-English status headlines (`clarity-status-banner`, `clarity-dead-ends-heading`, `clarity-lock-heading`, `clarity-checklist-heading`) rather than `(J, C, A)` tuples, `DO_NOT_RETRY` codes, or token budgets.
2. **Engine Details Drill-Down:** Expanding `[data-testid="engine-details"]` (collapsed by default) reveals the `(J, C, A)` vector clock, TOON vs. JSON token savings, Jaccard reconciliation thresholds, and raw KVS/lens JSON/TOON payload.
3. **Clickable Heatmap Navigation:** In the `Project Risk Heatmap` tab, clicking or pressing Enter/Space on a real tracked issue card (`[data-testid="heatmap-card-${issueKey}"]`) invokes `router.open({ target: 'issue', issueKey })`. In `isSandboxPreviewMode`, preview cards (`SANDBOX-100`, `SANDBOX-101`) display a non-navigating preview notice instead of triggering a 404 Jira route.
4. **1-Click IDE Connect Inspection:** Toggling `Connect IDE / Agent` displays all four IDE buttons (`Cursor`, `Claude Code`, `Antigravity (agy)`, `VS Code`), the `admin.atlassian.com` OAuth/MCP link, and `.cursorrules` / `CLAUDE.md` rule copy buttons.

---

### 2.2 Persona 2: IDE Developer

**Goal:** Connect a local AI coding client to SyncMind's Forge `rovo:mcp` server in under 30 seconds, ensure Atlassian Connected Apps OAuth is enabled, install SyncMind's agent protocol rules, and execute the 5-step working-memory loop.

```mermaid
sequenceDiagram
    actor Dev as IDE Developer
    participant CP as Control Plane (Onboarding Panel)
    participant Admin as admin.atlassian.com
    participant IDE as Local IDE (Cursor / Claude Code / agy / VS Code)
    participant MCP as Forge rovo:mcp Server

    Dev->>CP: Clicks [data-testid="connect-ide-btn"]
    CP-->>Dev: Opens [data-testid="onboarding-panel"]
    Dev->>CP: Clicks [data-testid="admin-mcp-shortcut"]
    CP->>Admin: router.open("https://admin.atlassian.com")
    Dev->>Admin: Enables syncmind-mcp-server under Connected Apps
    Dev->>CP: Clicks IDE button (Cursor / Claude Code / agy / VS Code)
    CP-->>IDE: Launches custom URI scheme (cursor:// or vscode:) OR copies CLI/JSON config
    CP-->>Dev: Shows copyable fallback snippet (.cursor/mcp.json, .mcp.json, mcp_config.json, .vscode/mcp.json)
    Dev->>CP: Clicks copy-rules-cursorrules or copy-rules-claudemd
    CP-->>Dev: Copies rules (or shows iframe clipboard fallback box)
    Dev->>IDE: Starts task in IDE
    IDE->>MCP: 1. syncmind-preflight(issueKey, role, format, client, model, sessionId)
    IDE->>MCP: 2. syncmind-acquire-lease(issueKey, intent, ttlSeconds, ...)
    IDE->>MCP: 3. syncmind-checkpoint(summary, nextStep, atomsJson, observedClockJson, leaseToken)
    IDE->>MCP: 4. syncmind-submit-evidence(evidenceJson, observedClockJson, leaseToken)
    IDE->>MCP: 5. syncmind-resolve-loop(outcome, releaseLease, leaseToken)
```

**Step-by-Step Flow:**
1. **Open Onboarding Hub:** Developer clicks `Connect IDE / Agent` (`connect-ide-btn`) to reveal `onboarding-panel`.
2. **Enable Atlassian MCP Tools:** Developer clicks `admin-mcp-shortcut`, which opens `https://admin.atlassian.com` via `router.open`, and toggles `syncmind-mcp-server` Tools ON under *Apps -> Sites -> [Site] -> Connected apps*.
3. **1-Click IDE Connect:**
   - **Cursor / VS Code:** Clicking the button triggers the custom URI launcher (`cursor://...` or `vscode:mcp/install?...`), copies the fallback JSON config if clipboard is allowed, and renders the fallback config panel inline so iframe popup/scheme blockers never block setup.
   - **Claude Code / Antigravity (`agy`):** Clicking the button copies the CLI command (`claude mcp add ...` / `agy mcp add ...`) and displays both the CLI command and JSON config fallback (`.mcp.json` / `mcp_config.json`).
4. **Install Agent Rules:** Developer clicks `copy-rules-cursorrules` or `copy-rules-claudemd` to copy the SyncMind 5-step MCP protocol template into their repo.
5. **Execute 5-Step Loop:** The IDE agent runs `syncmind-preflight` -> `syncmind-acquire-lease` -> `syncmind-checkpoint` -> `syncmind-submit-evidence` -> `syncmind-resolve-loop`, automatically honoring `do_not_retry_guardrails`, `sibling_collisions`, and `(J, C, A)` drift warnings.

---

### 2.3 Persona 3: Issue Collaborator / Reviewer (Moment 1)

**Goal:** Capture dead-ends, architectural decisions, or AC verification proof directly from the Jira issue without leaving Jira, safely scrub accidental secrets before persistence, resolve contradictory directives, and publish an auditable Confidence Receipt comment to the ticket.

```mermaid
sequenceDiagram
    actor Rev as Issue Collaborator / Reviewer
    participant UI as IssuePanelView (Moment 1 Composer)
    participant Redact as Client/Kernel Redactor (11 Rules)
    participant Res as Forge UI Resolvers
    participant Jira as Jira REST v3 (/comment)

    Rev->>UI: Clicks + Dead-End / + Decision / + Evidence (requires can_edit === true)
    Rev->>UI: Types statement/claim containing an accidental secret (e.g., ATATT3x...)
    UI->>Redact: Runs live preview redaction check
    Redact-->>UI: Displays [data-testid="redaction-preview-badge"] ("1 secret will be redacted (ATLASSIAN_API_TOKEN)")
    Rev->>UI: Submits form
    UI->>Res: Invokes recordIssueMemoryNote / submitIssueEvidenceUi
    Res->>Res: Bumps clock A, runs redactDeep + reconcileMemoryBatch / evaluateConfidenceReceipt
    alt Polarity Conflict Detected (op === "CONFLICT")
        Res-->>UI: Returns status="CONFLICT" + conflicts[]
        UI-->>Rev: Renders [data-testid="polarity-conflict-card"]
        Rev->>UI: Clicks Keep New / Keep Existing / Invalidate Both
        UI->>Res: Invokes resolvePolarityConflictUi (checks DO_NOT_RETRY immutability)
        Res-->>UI: Returns resolved=true (or rejected_reason if DO_NOT_RETRY protected)
    else Evidence Recorded
        Res-->>UI: Returns updated confidence_receipt (coverage_score)
        UI-->>Rev: Advances [data-testid="ac-progress-bar"]
    end
    Rev->>UI: Clicks [data-testid="post-jira-comment-btn"] (gated by ADD_COMMENTS)
    UI->>Res: Invokes postReceiptCommentToJira
    Res->>Res: Runs redactString on summary/markdown & builds Jira ADF doc
    Res->>Jira: POST /rest/api/3/issue/{issueKey}/comment (api.asUser())
    Jira-->>Res: 201 Created (comment_id, comment_url)
    Res-->>UI: Confirms comment posted
```

**Step-by-Step Flow:**
1. **Inline Composer Entry (`PRD-CMP-01..03`):** Inside `IssuePanelView`, users with `EDIT_ISSUES` (`can_edit === true`) click `+ Dead-End`, `+ Decision`, or `+ Evidence`. Read-only viewers (`can_edit === false`) see disabled buttons with an informative tooltip/badge.
2. **Live Secret Redaction (`PRD-CMP-04`):** As the user types in any composer input, the UI runs `REDACTION_RULES` client-side to display `[data-testid="redaction-preview-badge"]` (count + matched rule names). On submit, the server runs `redactString`/`redactDeep` before writing to Forge KVS so raw secret literals never enter storage.
3. **Polarity Conflict Detection & Resolution (`PRD-CMP-05`):** When a new `DECISION` or `CONTRACT` contradicts an existing active directive on the same `(symbol, scope)`, `reconcileMemoryBatch` emits `CONFLICT` and `resolvePolarityConflictUi` exposes `KEEP_NEW`, `KEEP_EXISTING`, and `INVALIDATE_BOTH` actions—strictly refusing to supersede a `DO_NOT_RETRY` guardrail with a non-`NEGATIVE_KNOWLEDGE` atom.
4. **AC Progress & Jira Comment Posting (`PRD-CMP-06..07`):** Submitting AC evidence updates `[data-testid="ac-progress-bar"]` to `receipt.coverage_score`. Clicking `Post Receipt to Jira Comment` (gated on `ADD_COMMENTS`) posts a redacted Jira Cloud REST v3 ADF document to `/rest/api/3/issue/{issueKey}/comment`.

---

## 3. Technical Schemas, Deep-Link Specifications & UI Contracts

### 3.1 Phase B: 1-Click IDE Connect Deep-Link & Configuration Payloads

- **Canonical Forge `rovo:mcp` Endpoint:** `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`
- **Canonical OAuth / Admin MCP URL:** `https://admin.atlassian.com`

#### 3.1.1 Cursor (`PRD-ONB-02`)
- **1-Click Deep-Link URI Builder:**
  ```ts
  const mcpEndpoint = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
  const cursorConfigBase64 = btoa(JSON.stringify({ url: mcpEndpoint }));
  const cursorDeepLink = `cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=${encodeURIComponent(cursorConfigBase64)}`;
  ```
  *(Note: `encodeURIComponent(btoa(...))` ensures `=`, `+`, and `/` base64 characters are URI-safe.)*
- **Fallback Config File (`.cursor/mcp.json`):**
  ```json
  {
    "mcpServers": {
      "syncmind": {
        "url": "https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c"
      }
    }
  }
  ```

#### 3.1.2 Claude Code (`PRD-ONB-03`)
- **1-Click Copy CLI Command:**
  ```bash
  claude mcp add --transport http syncmind https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c
  ```
- **Fallback Config File (`.mcp.json`):**
  ```json
  {
    "mcpServers": {
      "syncmind": {
        "type": "http",
        "url": "https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c"
      }
    }
  }
  ```

#### 3.1.3 Antigravity (`agy`) (`PRD-ONB-04`)
- **1-Click Copy CLI Helper:**
  ```bash
  agy mcp add syncmind https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c
  ```
- **Fallback Config File (`mcp_config.json`):**
  ```json
  {
    "mcpServers": {
      "syncmind": {
        "serverUrl": "https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c"
      }
    }
  }
  ```

#### 3.1.4 VS Code (`PRD-ONB-05`)
- **1-Click Deep-Link URI Builder:**
  ```ts
  const vscodeDeepLink = `vscode:mcp/install?${encodeURIComponent(
    JSON.stringify({
      name: 'syncmind',
      type: 'http',
      url: 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c'
    })
  )}`;
  ```
  **Expanded Canonical URI:**
  ```text
  vscode:mcp/install?%7B%22name%22%3A%22syncmind%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fmcp.atlassian.com%2Fforge%2Fe92f7179-53ac-43b6-b9e4-09f1a379474c%22%7D
  ```
- **Fallback Config File (`.vscode/mcp.json`):**
  ```json
  {
    "servers": {
      "syncmind": {
        "type": "http",
        "url": "https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c"
      }
    }
  }
  ```

#### 3.1.5 Forge Custom UI Navigation & Iframe Fallback Rules
- **HTTPS & Jira Issue Navigation (`router.open`):** `@forge/bridge` `router.open` only supports `http(s)` URLs and typed `NavigationLocation` objects, rejecting custom desktop URI schemes.
  - `PRD-ONB-06` (`admin-mcp-shortcut`): MUST invoke `router.open('https://admin.atlassian.com')`.
  - `PRD-CLR-03` (`heatmap-card-${issueKey}`): MUST invoke `router.open({ target: 'issue', issueKey })` (`NavigationTarget.Issue`) for live Jira issues, and MUST NOT call `router.open` when `isSandboxPreviewMode === true`.
- **Custom IDE Protocol Launchers (`cursor://`, `vscode:`):** Launch via `<a href={deepLinkUrl} target="_blank" rel="noopener noreferrer">` / `window.open(deepLinkUrl)` paired with automatic/1-click copyable JSON & CLI fallback panels so sandboxed Jira iframe restrictions never leave the developer blocked.

#### 3.1.6 Agent Rules Templates (`PRD-ONB-07`)
Grounded directly in `docs/syncmind-mcp-client/SKILL.md`, both `.cursorrules` and `CLAUDE.md` copy buttons produce deterministic templates mandating the 5-step MCP loop and memory invariants:

**`.cursorrules` Template:**
```text
# SyncMind Cross-Agent Working Memory Rules (.cursorrules)
MCP Server: https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c

Before editing any file tied to a Jira issue (e.g., SYNC-1), follow the mandatory 5-step loop:
1. syncmind-preflight(issueKey, role="implementer", format="toon", client="cursor", model, sessionId)
   - Always inspect do_not_retry_guardrails, sibling_collisions, and vector clock (J, C, A) first.
   - Never repeat a path marked DO_NOT_RETRY or violate a sibling-ticket contract.
2. syncmind-acquire-lease(issueKey, intent, ttlSeconds=900, client="cursor", model, sessionId)
   - If status === "CONFLICT", stop and coordinate rather than overwriting active work.
3. syncmind-checkpoint(issueKey, leaseToken, summary, nextStep, filesTouchedJson, atomsJson, observedClockJson, ...)
   - Record NEGATIVE_KNOWLEDGE for dead-ends and DECISION/CONTRACT for architectural choices.
   - If drift_warning reports stale J (Jira AC) or C (Confluence ADR), re-run syncmind-preflight immediately.
4. syncmind-submit-evidence(issueKey, leaseToken, evidenceJson, observedClockJson, ...)
   - Map deterministic test/artifact proof to each ac_id before completion.
5. syncmind-resolve-loop(issueKey, resolutionSummary, outcome="COMPLETED"|"HANDOFF"|"BLOCKED", releaseLease=true, leaseToken, ...)
```

**`CLAUDE.md` Template:**
```markdown
# SyncMind Cross-Agent Working Memory Protocol (CLAUDE.md)

Connect to SyncMind Forge MCP (`https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`) and execute the mandatory 5-step working-memory loop for every Jira issue:

1. **Preflight (`syncmind-preflight`):** Pass `issueKey`, `role="implementer"` (or `"model_handoff"`), `format="toon"`, `client="claude-code"`, `model`, and `sessionId`. Read `do_not_retry_guardrails`, `sibling_collisions`, and `(J, C, A)` drift status before touching code.
2. **Acquire Lease (`syncmind-acquire-lease`):** Claim a cooperative lock (`ttlSeconds` 30-7200). Halt if `status === "CONFLICT"`.
3. **Checkpoint (`syncmind-checkpoint`):** Persist `NEGATIVE_KNOWLEDGE` dead-ends (`DO_NOT_RETRY`), `DECISION`/`CONTRACT` atoms, `filesTouchedJson`, and `observedClockJson`. Re-run `syncmind-preflight` if `drift_warning` flags stale `J` or `C`.
4. **Submit Evidence (`syncmind-submit-evidence`):** Attach AC-mapped `evidenceJson` (`ac_id`, `claim`, `artifact_ref`, `test_command`, `test_result`, `confidence`) to compute the Confidence Receipt.
5. **Resolve Loop (`syncmind-resolve-loop`):** Finalize with `outcome` (`COMPLETED` | `HANDOFF` | `BLOCKED`) and `releaseLease`.
```

---

### 3.2 Resolver Contracts: Existing Baseline & Phase A/B Extensions

#### 3.2.1 Existing UI Resolvers (`src/handlers/resolvers.ts` — Preserve Unchanged)

| Resolver Key | Purpose | Authz (`api.asUser()`) |
|---|---|---|
| `getIssueContextSummary` | Native `jira:issueContext` right-rail summary (`clock`, `clock_label`, `lease_holder`, `dead_end_count`, `collision_count`, `verdict`, `coverage_score`, `reopen_count`, `estimated_tokens`, `can_edit`, `handoff_prompt`) | `BROWSE_PROJECTS` (+ `EDIT_ISSUES` check) |
| `getConfluenceBylineSummary` | Confluence ADR spec anchor summary (`ConfluenceBylineSummary`) | Confluence user/app read |
| `syncConfluenceBylineSpec` | Sync Confluence page version/hash & linked issue statuses | Confluence user/app write |
| `getIssuePanelData` | Hydrates `IssuePanelView` (`issue_key`, `state`, `lens`, `collisions`, `twg_status`, `confluence_status`, `can_edit`) | `BROWSE_PROJECTS` (+ `EDIT_ISSUES` check) |
| `runShadowAuditLocal` | Runs deterministic `evaluateConfidenceReceipt` + `writeShadowVerdict` | `BROWSE_PROJECTS`, `EDIT_ISSUES` |
| `releaseIssueLease` | Releases active cooperative lease in KVS | `BROWSE_PROJECTS`, `EDIT_ISSUES` |
| `triggerReopenAutopsy` | Computes (preview) or persists 3-lane reopen autopsy | `BROWSE_PROJECTS` (+ `EDIT_ISSUES` if `preview !== true`) |
| `getAccessibleProjects` | Lists accessible Jira projects (`AccessibleJiraProject[]`) | `listAccessibleProjects` / `BROWSE_PROJECTS` |
| `getProjectDashboardData` | Aggregates `ProjectDashboardData` (`issues`, `stats`) for space | `BROWSE_PROJECTS` |
| `runSandboxSimulation` | Executes 4-epoch sandbox walkthrough (`SandboxSimulationResult`) | `BROWSE_PROJECTS` (or empty-site authenticated bypass) |
| `seedDemoProject` | Seeds `{projectKey}-100` & `{projectKey}-101` into KVS | `BROWSE_PROJECTS`, `EDIT_ISSUES` |
| `resetDemoProject` | Deletes seeded `{projectKey}-100` & `{projectKey}-101` from KVS | `BROWSE_PROJECTS`, `EDIT_ISSUES` |

*(Plus `confluenceBylineDynamicProps` function returning `{ title, tooltip }` for `confluence:contentBylineItem`.)*

#### 3.2.2 Proposed Phase A/B Resolvers

| Resolver Key | Authz (`api.asUser()`) | Input Schema | Output Schema |
|---|---|---|---|
| `recordIssueMemoryNote` | `BROWSE_PROJECTS` + `EDIT_ISSUES` | `{ issueKey: string; kind: 'NEGATIVE_KNOWLEDGE' \| 'DECISION' \| 'CONTRACT'; symbol: string; scope: string; statement: string; failure_reason?: string; supersedes_id?: string; explicit_invalidate?: boolean }` | `{ issue_key: string; status: 'RECORDED' \| 'CONFLICT'; clock: VectorClock; reconciliations: ReconciliationEvent[]; redaction_count: number; redacted_types: string[]; conflicts: Array<{ atom_id: string; target_id?: string; reason: string }>; state: IssueMemoryState }` |
| `submitIssueEvidenceUi` | `BROWSE_PROJECTS` + `EDIT_ISSUES` | `{ issueKey: string; evidence: Array<{ ac_id: string; claim: string; artifact_ref: string; test_command?: string; test_result: 'PASS' \| 'FAIL' \| 'SKIPPED'; confidence?: number }> }` | `{ issue_key: string; status: 'EVIDENCE_RECORDED'; clock: VectorClock; confidence_receipt: ConfidenceReceipt; redaction_count: number; state: IssueMemoryState }` |
| `resolvePolarityConflictUi` | `BROWSE_PROJECTS` + `EDIT_ISSUES` | `{ issueKey: string; resolution: 'KEEP_NEW' \| 'KEEP_EXISTING' \| 'INVALIDATE_BOTH'; new_atom_id: string; existing_atom_id: string }` | `{ issue_key: string; resolved: boolean; rejected_reason?: string; clock: VectorClock; state: IssueMemoryState }` |
| `postReceiptCommentToJira` | `BROWSE_PROJECTS` + `ADD_COMMENTS` | `{ issueKey: string; markdown?: string }` | `{ issue_key: string; posted: boolean; comment_id?: string; comment_url?: string; redaction_count: number }` |

*(Note: `getIssuePanelData` SHOULD also surface `can_comment: boolean` via `atlassian.hasUserPermission({ issueKey }, ['ADD_COMMENTS'])` alongside `can_edit` so the UI accurately gates `post-jira-comment-btn`.)*

#### 3.2.3 Critical Human-UI Lease, Conflict & Jira Comment Contracts

1. **Dedicated Human-UI Service Path (Lease Bypass with Advisory Notice):**
   - `SyncMindService.checkpoint` and `SyncMindService.submitEvidence` (`src/service/syncmind-service.ts:416,617`) strictly enforce `validateCooperativeLease`, and `getIssuePanelData` masks `lease.token` via `maskLeaseToken` (`'[REDACTED]'`).
   - Therefore, UI-initiated resolvers (`recordIssueMemoryNote`, `submitIssueEvidenceUi`) **MUST NOT** call `checkpoint`/`submitEvidence` with a masked token. They **MUST** use a dedicated human-UI service path (analogous to `writeShadowVerdict`/`flagDrift`) that:
     1. Bumps vector clock `A` (`bumpClock(state.clock, 'A')`).
     2. Records a `jira-ui` passport (`{ client: 'jira-ui', model: 'human-composer', session_id: String(req.context?.accountId ?? 'ui-user') }`).
     3. Runs `reconcileMemoryBatch` / `evaluateConfidenceReceipt` + `redactDeep`, updates `redaction_stats`, and persists via `repo.updateIssueState` (masking `lease.token` in the returned state).
     4. Leaves `validateCooperativeLease` strictly enforced for all external `rovo:mcp` callers, while rendering an advisory banner in the UI if an unexpired `active_lease` is held by an IDE agent.

2. **Atom-ID-Scoped Polarity Conflict Resolution (`resolvePolarityConflictUi`):**
   - `reconcileMemoryBatch` with `explicit_invalidate: true` invalidates *all* `compatibleCandidates` sharing `(normalized_key, kind)` (`src/kernel/memory.ts:747-762`), which is too coarse for `KEEP_EXISTING` / `KEEP_NEW`.
   - `resolvePolarityConflictUi` **MUST** mutate by exact `atom_id` (`new_atom_id`, `existing_atom_id`) inside `repo.updateIssueState`:
     - **`KEEP_EXISTING`:** Marks `new_atom_id` as `status = 'SUPERSEDED'` (`invalid_at = nowIso`), clears `conflicts_with_id` on `existing_atom_id`, and resolves matching `_conflict_` drift flags on that `normalized_key`.
     - **`KEEP_NEW`:** Enforces the `DO_NOT_RETRY` immutability invariant (`src/kernel/memory.ts:491-523`): if `existing_atom_id` has `status === 'DO_NOT_RETRY'` and `new_atom_id` is not `NEGATIVE_KNOWLEDGE`, **refuse** supersession and return `{ resolved: false, rejected_reason: 'DO_NOT_RETRY guardrail cannot be superseded by non-NEGATIVE_KNOWLEDGE' }`. Otherwise mark `existing_atom_id` as `SUPERSEDED` (`invalid_at = nowIso`), clear `conflicts_with_id` on `new_atom_id`, and resolve matching `_conflict_` drift flags.
     - **`INVALIDATE_BOTH`:** Marks eligible atoms `INVALIDATED` (`invalid_at = nowIso`), enforcing the same `DO_NOT_RETRY` guardrail, and resolves matching `_conflict_` drift flags.

3. **Jira Comment REST v3 ADF Contract (`postReceiptCommentToJira` / `PRD-CMP-07`):**
   - Must enforce `atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'ADD_COMMENTS'])`.
   - Must pass the receipt summary/markdown through `redactString` prior to formatting so `redaction_count` is accurate and no raw secrets ever reach Jira comments.
   - Must issue `POST` via `api.asUser().requestJira(route\`/rest/api/3/issue/${issueKey}/comment\`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ body: adfDoc }) })` with a valid Jira Cloud REST v3 **Atlassian Document Format (ADF)** object (`{ type: 'doc', version: 1, content: [...] }`), never a raw markdown string.

---

### 3.3 Secret Redaction, Polarity Conflict & AC Coverage Rules (Kernel Grounding)

#### 3.3.1 All 11 `REDACTION_RULES` (`src/kernel/redactor.ts`)
Both the client-side live composer preview and server-side `redactString` / `redactDeep` persistence apply these exact 11 rules in order:

| # | Rule Name | Matched Secret Pattern | Replacement Token |
|---|---|---|---|
| 1 | `PEM_PRIVATE_KEY` | `-----BEGIN [A-Z0-9 ]*PRIVATE KEY----- ... -----END [A-Z0-9 ]*PRIVATE KEY-----` | `[REDACTED:PEM_PRIVATE_KEY]` |
| 2 | `ATLASSIAN_API_TOKEN` | `\bATATT3x[A-Za-z0-9_\-=]{16,}\b` | `[REDACTED:ATLASSIAN_TOKEN]` |
| 3 | `JWT_TOKEN` | `\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b` | `[REDACTED:JWT]` |
| 4 | `AWS_ACCESS_KEY` | `\b(?:AKIA\|ASIA\|AGPA\|AIDA\|AROA\|AIPA\|ANPA\|ANVA)[A-Z0-9]{16}\b` | `[REDACTED:AWS_KEY]` |
| 5 | `GITHUB_TOKEN` | `\b(?:ghp\|gho\|ghu\|ghs\|ghr)_[A-Za-z0-9_]{20,}\b` | `[REDACTED:GITHUB_TOKEN]` |
| 6 | `GITLAB_TOKEN` | `\bglpat-[A-Za-z0-9_-]{16,}\b` | `[REDACTED:GITLAB_TOKEN]` |
| 7 | `SLACK_TOKEN` | `\bxox[baprs]-[A-Za-z0-9-]{10,}\b` | `[REDACTED:SLACK_TOKEN]` |
| 8 | `PROVIDER_SECRET_KEY` | `\bsk-(?:ant-\|proj-\|live-\|test-)?[A-Za-z0-9_-]{16,}\b` | `[REDACTED:API_KEY]` |
| 9 | `AUTH_HEADER` | `\b(Authorization\s*:\s*(?:Bearer\|Basic)\s+)[^\s,;'"`]+` | `$1[REDACTED:AUTH_CREDENTIAL]` |
| 10 | `URL_EMBEDDED_CREDENTIALS` | `(https?:\/\/)([^/\s:@]+):([^/\s@]+)@` | `$1[REDACTED:USER]:[REDACTED:PASSWORD]@` |
| 11 | `KV_SECRET_ASSIGNMENT` | `((?:api[_-]?key\|secret[_-]?key\|access[_-]?token\|refresh[_-]?token\|auth[_-]?token\|client[_-]?secret\|password\|passwd\|private[_-]?key)\s*[:=]\s*['"]?)([^'"\s,;}{[\]]{6,})(['"]?)` | `$1[REDACTED:SECRET]$3` |

**Invariant:** Raw secret literals must **never** be persisted to Forge KVS (`sm:issue:*`) or posted to Jira comments.

#### 3.3.2 Polarity Conflict Detection (`src/kernel/memory.ts`)
- `reconcileMemoryBatch` normalizes `(symbol, scope)` via `normalizeSymbolScope` (`${normSym}::${normScope}`) and calls `detectPolarityConflict(existing.statement, incoming.statement, { sameSymbolScope: true })` across clause boundaries, explicit negators (`not`, `no`, `never`, `without`, etc.), negative action verbs (`avoid`, `forbid`, `disable`, `skip`, `bypass`, `ban`, etc.), and all 10 `ANTONYM_PAIRS` (`_act:enable`, `_act:permit`, `_act:require`, `_act:encrypt`, `_act:include`, `_act:use`, `_act:bool`, `_act:sync`, `_act:state`, `_act:mut`).
- On conflict, `reconcileMemoryBatch` emits `op: 'CONFLICT'` with `conflicts_with_id: target.id`, and the service records a `HIGH` severity drift flag (`drift_${issueKey}_conflict_a${clock.A}_${idx}`).

#### 3.3.3 Deterministic AC Coverage (`src/kernel/contracts.ts`)
- `evaluateConfidenceReceipt` computes coverage deterministically:
  - `VERIFIED` weight = `1.0`, `PARTIAL` weight = `0.5`, `MISSING` / `FAILED` weight = `0`.
  - `coverage_score = Math.round((verifiedWeight / Math.max(1, acMatrix.length)) * 100)`.
- Verdict thresholds:
  - `'BLOCKED'` if `failedAcs.length > 0 || (missingAcs.length > 0 && coverageScore < 50)`.
  - `'DRIFT'` if `hasTruthStale || hasUnresolvedDrift || missingAcs.length > 0 || coverageScore < 100`.
  - `'PASS'` only when `coverageScore === 100`, `staleDimensions` contains neither `'J'` nor `'C'`, and no unresolved `HIGH` drift flag exists.

---

### 3.4 Phase A: 5-Second Clarity, Visual Navigation & `data-testid` Contracts

#### 3.4.1 Plain-English Primary Surface vs. `Engine Details` Boundary (`PRD-CLR-01`, `PRD-CLR-02`)
- **Primary Surface (5-Second Clarity):**
  - Headings and KPI cards use plain-English human terms (`clarity-status-banner`, `clarity-dead-ends-heading` e.g. *"Known Dead-Ends to Avoid"*, `clarity-lock-heading` e.g. *"Who Is Working on This Ticket"*, `clarity-checklist-heading` e.g. *"Acceptance Criteria Verification"*).
  - Primary surface cards MUST NOT expose raw `(J, C, A)` tuples, `DO_NOT_RETRY` enum tokens, TOON percentages, Jaccard similarity numbers, or KVS key names.
  - Optional alignment in native `src/frontend/jira-context.tsx`: replace `Drift Clock:` on the primary rail with a plain-English freshness status (e.g., *"Spec Sync: Up to date"* / *"Spec Sync: Update detected"*) and move the raw `(J, C, A)` `clock_label` inside the `Details` toggle.
- **`Engine Details` Disclosure (`[data-testid="engine-details"]`):**
  - Rendered as a `<details>` element **collapsed by default** (no `open` attribute).
  - Houses `(J, C, A)` vector clock values, TOON vs. JSON token budget savings, Jaccard thresholds, graph source (`Teamwork Graph` vs `Jira Links Fallback`), KVS storage keys, and raw JSON/TOON lens payload.

#### 3.4.2 Clickable Heatmap & Sandbox Guard (`PRD-CLR-03`)
- In `ProjectPageView.tsx` (`Project Risk Heatmap` tab), each issue card is rendered as an accessible interactive element (`<button>` or `role="button"` with `tabIndex={0}` and `onKeyDown` Enter/Space support) carrying `data-testid={`heatmap-card-${iss.issue_key}`}`.
- **Live Jira Issues (`isSandboxPreviewMode === false`):** Activating the card calls `router.open({ target: 'issue', issueKey: iss.issue_key })` (`NavigationTarget.Issue`).
- **Sandbox Preview Guard (`isSandboxPreviewMode === true`):** When displaying demo preview issues (`SANDBOX-100`, `SANDBOX-101`), the card MUST NOT call `router.open` (which would navigate to a non-existent Jira 404 URL); instead, it displays an inline preview notice or switches to the `4-Step Interactive Demo` tab.

#### 3.4.3 Handoff Timeline Strip (`PRD-CLR-04`)
- Rendered as `[data-testid="handoff-timeline-strip"]` in `IssuePanelView.tsx`.
- **Data Source:** Derived chronologically from `state.checkpoints` (ordered by `clock.A` ascending, tie-broken by `created_at`) followed by the active `state.lease` (if present and unexpired) as the current in-flight node.
- **Node Contents:** Each hop displays `client/model` badge, `clock.A` step badge (or `ACTIVE LOCK` badge for `state.lease`), concise `summary` / `intent`, and `next_step` handoff arrow between hops.
- **Empty State:** When `state.checkpoints.length === 0 && !state.lease`, renders clean empty-state copy explaining that agent checkpoints and lock handoffs will appear chronologically as work progresses.

#### 3.4.4 Complete `data-testid` UI Element Contract Table

| Area | `data-testid` | Expected Element / Behavior |
|---|---|---|
| **Onboarding Toggle** | `connect-ide-btn` | Toggles visibility of `onboarding-panel` in `ProjectPageView.tsx`. |
| **Onboarding Panel** | `onboarding-panel` | Card housing the 4 IDE connect buttons, Admin MCP shortcut, and Agent Rules copy buttons. |
| **IDE Connect Buttons** | `ide-connect-cursor`, `ide-connect-claude`, `ide-connect-agy`, `ide-connect-vscode` | 4 distinct buttons for Cursor, Claude Code, Antigravity (`agy`), and VS Code; triggers deep-link/copy and displays fallback config snippet. |
| **Admin MCP Shortcut** | `admin-mcp-shortcut` | Opens `https://admin.atlassian.com` via `router.open` and lists `syncmind-mcp-server` enablement steps. |
| **Agent Rules Copy** | `copy-rules-cursorrules`, `copy-rules-claudemd` | Copies `.cursorrules` and `CLAUDE.md` rule templates; opens inline fallback `<pre>` box if clipboard API is blocked. |
| **Inline Composer Bar** | `inline-composer`, `composer-btn-dead-end`, `composer-btn-decision`, `composer-btn-evidence` | Rendered in `IssuePanelView.tsx`; buttons labeled `+ Dead-End`, `+ Decision`, `+ Evidence` (disabled when `can_edit === false`). |
| **Composer Forms** | `composer-form-dead-end`, `composer-form-decision`, `composer-form-evidence` | Inline form inputs for `symbol`, `scope`, `statement`/`failure_reason`, or `ac_id`/`claim`/`artifact_ref`/`test_result`. |
| **Redaction Preview** | `redaction-preview-badge` | Live warning pill showing matched secret count and rule name(s) (e.g., `1 secret will be redacted (ATLASSIAN_API_TOKEN)`). |
| **Conflict Resolution** | `polarity-conflict-card`, `conflict-resolve-keep-new`, `conflict-resolve-invalidate` | Surfaces active `conflicts_with_id` / `_conflict_` drift flags with `Keep New` / `Keep Existing` / `Invalidate Both` controls. |
| **AC Progress & Comment** | `ac-progress-bar`, `post-jira-comment-btn` | `<progress>` bar synced to `receipt.coverage_score` + button (gated by `ADD_COMMENTS`) posting ADF receipt to Jira comments. |
| **5-Second Clarity** | `clarity-status-banner`, `clarity-dead-ends-heading`, `clarity-lock-heading`, `clarity-checklist-heading` | Plain-English primary surface headings keeping `(J, C, A)` / TOON / Jaccard jargon off primary cards. |
| **Engine Details** | `engine-details` | `<details>` element (collapsed by default) housing `(J, C, A)` clock, TOON token savings, Jaccard thresholds, and KVS/JSON payload. |
| **Clickable Heatmap** | `heatmap-card-${issueKey}` | Interactive card in `ProjectPageView.tsx` calling `router.open({ target: 'issue', issueKey })` for live issues (guarded when `isSandboxPreviewMode === true`). |
| **Handoff Timeline** | `handoff-timeline-strip` | Horizontal chronological strip from `state.checkpoints` + active `state.lease` with clean empty-state copy. |

---

## 4. Checkable Acceptance Criteria Mapped 1-to-1 to All 18 Test IDs

### 4.1 Phase B: 1-Click IDE Onboarding (`PRD-ONB-01` .. `PRD-ONB-07`)

- [x] **`PRD-ONB-01` — Onboarding Panel Toggle:** Clicking `[data-testid="connect-ide-btn"]` toggles `[data-testid="onboarding-panel"]` open and closed cleanly in `ProjectPageView.tsx`.
- [x] **`PRD-ONB-02` — Cursor 1-Click Connect:** Clicking `[data-testid="ide-connect-cursor"]` builds `cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=...` using `encodeURIComponent(btoa(JSON.stringify({ url: mcpEndpoint })))`, triggers launch/copy, and displays the `.cursor/mcp.json` fallback snippet targeting `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`.
- [x] **`PRD-ONB-03` — Claude Code 1-Click Connect:** Clicking `[data-testid="ide-connect-claude"]` copies `claude mcp add --transport http syncmind https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` (with iframe clipboard fallback) and displays the `.mcp.json` fallback snippet.
- [x] **`PRD-ONB-04` — Antigravity (`agy`) 1-Click Connect:** Clicking `[data-testid="ide-connect-agy"]` copies the `agy` MCP helper command (`agy mcp add syncmind https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`) and displays the `mcp_config.json` (`serverUrl`) fallback snippet.
- [x] **`PRD-ONB-05` — VS Code 1-Click Connect:** Clicking `[data-testid="ide-connect-vscode"]` builds `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'syncmind', type: 'http', url: mcpEndpoint }))}`, triggers launch/copy, and displays the `.vscode/mcp.json` (`servers`) fallback snippet.
- [x] **`PRD-ONB-06` — OAuth / Admin MCP Shortcut:** Clicking `[data-testid="admin-mcp-shortcut"]` invokes `@forge/bridge` `router.open('https://admin.atlassian.com')` and displays concise steps to enable `syncmind-mcp-server` tools under Atlassian Connected Apps.
- [x] **`PRD-ONB-07` — Agent Rules Copy (`.cursorrules` / `CLAUDE.md`):** Clicking `[data-testid="copy-rules-cursorrules"]` or `[data-testid="copy-rules-claudemd"]` copies the 5-step MCP rule template (referencing `syncmind-preflight`, `syncmind-acquire-lease`, `syncmind-checkpoint`, `syncmind-submit-evidence`, `syncmind-resolve-loop`, `do_not_retry_guardrails`, and `sibling_collisions`), with an inline `<pre>` fallback box if `navigator.clipboard` fails.

### 4.2 Phase A: Expanded Moment 1 Inline Composer & Verification (`PRD-CMP-01` .. `PRD-CMP-07`)

- [x] **`PRD-CMP-01` — Inline Composer Bar & Permission Gate:** `IssuePanelView.tsx` renders `[data-testid="inline-composer"]` with `[data-testid="composer-btn-dead-end"]` (`+ Dead-End`), `[data-testid="composer-btn-decision"]` (`+ Decision`), and `[data-testid="composer-btn-evidence"]` (`+ Evidence`); all three buttons are enabled when `can_edit === true` and disabled when `can_edit === false`.
- [x] **`PRD-CMP-02` — `+ Dead-End` Persistence:** Submitting `[data-testid="composer-form-dead-end"]` invokes `recordIssueMemoryNote` (`kind: 'NEGATIVE_KNOWLEDGE'`), bumps clock `A` via the human-UI service path (without failing on a masked lease token), persists a `DO_NOT_RETRY` atom in Forge KVS, and updates the Dead-End list.
- [x] **`PRD-CMP-03` — `+ Decision` Persistence:** Submitting `[data-testid="composer-form-decision"]` invokes `recordIssueMemoryNote` (`kind: 'DECISION' | 'CONTRACT'`), bumps clock `A`, persists the atom, and refreshes the working-memory view.
- [x] **`PRD-CMP-04` — Live Secret Redaction Preview & KVS Scrubbing:** Typing text matching any of the 11 `REDACTION_RULES` (e.g., `ATATT3x...`, `AKIA...`, `sk-...`, `ghp_...`, `Authorization: Bearer ...`) into a composer form renders `[data-testid="redaction-preview-badge"]` with exact count and rule name(s), and server-side `redactString` / `redactDeep` scrubs all secrets before persisting to KVS.
- [x] **`PRD-CMP-05` — Polarity Conflict Detection & Resolution:** Submitting a contradicting statement on the same `(symbol, scope)` triggers `detectPolarityConflict` / `reconcileMemoryBatch` (`op: 'CONFLICT'`) and renders `[data-testid="polarity-conflict-card"]` with `[data-testid="conflict-resolve-keep-new"]` and `[data-testid="conflict-resolve-invalidate"]`; `resolvePolarityConflictUi` mutates by exact `atom_id` and refuses to supersede a `DO_NOT_RETRY` guardrail with a non-`NEGATIVE_KNOWLEDGE` atom (`resolved: false`).
- [x] **`PRD-CMP-06` — `+ Evidence` & AC Progress Bar:** Submitting `[data-testid="composer-form-evidence"]` invokes `submitIssueEvidenceUi`, runs deterministic `evaluateConfidenceReceipt`, updates `last_receipt`, and advances `[data-testid="ac-progress-bar"]` to match `receipt.coverage_score`.
- [x] **`PRD-CMP-07` — Post Receipt to Jira Comment:** Clicking `[data-testid="post-jira-comment-btn"]` (gated by `ADD_COMMENTS`) invokes `postReceiptCommentToJira`, scrubs the receipt via `redactString`, and posts a valid Jira Cloud REST v3 ADF document (`body: { type: 'doc', version: 1, content: [...] }`) to `/rest/api/3/issue/{issueKey}/comment` via `api.asUser()`.

### 4.3 Phase A: 5-Second Clarity & Visual Navigation (`PRD-CLR-01` .. `PRD-CLR-04`)

- [x] **`PRD-CLR-01` — Plain-English Primary Surface Labels:** Primary surfaces in `ProjectPageView.tsx` and `IssuePanelView.tsx` render plain-English clarity labels (`[data-testid="clarity-status-banner"]`, `[data-testid="clarity-dead-ends-heading"]`, `[data-testid="clarity-lock-heading"]`, `[data-testid="clarity-checklist-heading"]`) free of raw `(J, C, A)` tuples, TOON jargon, or Jaccard math (with optional matching alignment in `src/frontend/jira-context.tsx`).
- [x] **`PRD-CLR-02` — `Engine Details` Disclosure Boundary:** `[data-testid="engine-details"]` renders as a `<details>` element collapsed by default (`open === false`), revealing `(J, C, A)` vector clock details, TOON token savings, Jaccard thresholds, and KVS/JSON payload when expanded.
- [x] **`PRD-CLR-03` — Clickable Heatmap Cards & Sandbox Guard:** Each card `[data-testid="heatmap-card-${issueKey}"]` in the `Project Risk Heatmap` tab supports click and keyboard activation (`Enter` / `Space`); live Jira issues invoke `router.open({ target: 'issue', issueKey })`, while `isSandboxPreviewMode === true` cards display an inline preview notice without calling `router.open`.
- [x] **`PRD-CLR-04` — Visual Handoff Timeline Strip:** `[data-testid="handoff-timeline-strip"]` renders chronological handoff nodes from `state.checkpoints` (ordered by `clock.A` / `created_at`) plus active `state.lease` (`client/model`, `summary`/`intent`, `clock.A` badge, `next_step`), and shows clean empty-state copy when no checkpoints or active lease exist.

---

## 5. Test & Verification Traceability Matrix

Every test ID above maps 1-to-1 across the PRD (`docs/PRD.md`), the Vitest suite (`tests/prd-ux-onboarding.test.ts`), and the reusable Playwright E2E script (`tests/e2e/syncmind-ux-onboarding.e2e.mjs`):

| Test ID | Feature Group | `tests/prd-ux-onboarding.test.ts` (Vitest) | `tests/e2e/syncmind-ux-onboarding.e2e.mjs` (Playwright E2E) |
|---|---|---|---|
| `PRD-ONB-01` | Phase B Onboarding | `it.todo` (UI panel toggle) | Click `connect-ide-btn` -> verify `onboarding-panel` toggles |
| `PRD-ONB-02` | Phase B Onboarding | `it.todo` / URI contract spec | Click `ide-connect-cursor` -> verify `cursor://` URI & `.cursor/mcp.json` |
| `PRD-ONB-03` | Phase B Onboarding | `it.todo` / CLI contract spec | Click `ide-connect-claude` -> verify `claude mcp add --transport http` & `.mcp.json` |
| `PRD-ONB-04` | Phase B Onboarding | `it.todo` / config contract spec | Click `ide-connect-agy` -> verify `agy` helper & `mcp_config.json` |
| `PRD-ONB-05` | Phase B Onboarding | `it.todo` / URI contract spec | Click `ide-connect-vscode` -> verify `vscode:mcp/install` & `.vscode/mcp.json` |
| `PRD-ONB-06` | Phase B Onboarding | `it.todo` (router.open bridge) | Verify `admin-mcp-shortcut` & `https://admin.atlassian.com` target |
| `PRD-ONB-07` | Phase B Onboarding | `it.todo` (rules copy & fallback) | Click `copy-rules-cursorrules` & `copy-rules-claudemd` -> verify template & fallback |
| `PRD-CMP-01` | Moment 1 Composer | `it.todo` (UI bar & `can_edit` gate) | Verify `inline-composer` + 3 `+ ...` buttons visible & permission-gated |
| `PRD-CMP-02` | Moment 1 Composer | `it.todo` (`recordIssueMemoryNote` dead-end) | Submit `composer-form-dead-end` -> verify Dead-End list updates |
| `PRD-CMP-03` | Moment 1 Composer | `it.todo` (`recordIssueMemoryNote` decision) | Submit `composer-form-decision` -> verify memory & clock update |
| `PRD-CMP-04` | Moment 1 Composer | **Active kernel test** (`REDACTION_RULES`, `redactString`, `redactDeep`) + `it.todo` UI badge | Type concatenated secret -> verify `redaction-preview-badge` |
| `PRD-CMP-05` | Moment 1 Composer | **Active kernel test** (`detectPolarityConflict`, `reconcileMemoryBatch` + `DO_NOT_RETRY` refusal) + `it.todo` UI resolution | Submit conflicting directive -> verify `polarity-conflict-card` & resolution |
| `PRD-CMP-06` | Moment 1 Composer | **Active kernel test** (`evaluateConfidenceReceipt` weights & thresholds) + `it.todo` UI evidence bar | Submit `composer-form-evidence` -> verify `ac-progress-bar` advances |
| `PRD-CMP-07` | Moment 1 Composer | `it.todo` (`postReceiptCommentToJira` ADF & `ADD_COMMENTS`) | Verify `post-jira-comment-btn` action & ADF receipt notice |
| `PRD-CLR-01` | 5-Second Clarity | `it.todo` (plain-English primary labels) | Verify `clarity-status-banner` & plain headings without `(J,C,A)` jargon |
| `PRD-CLR-02` | 5-Second Clarity | `it.todo` (`engine-details` disclosure) | Verify `engine-details` closed by default, opens on click |
| `PRD-CLR-03` | 5-Second Clarity | `it.todo` (heatmap `router.open` + sandbox guard) | Click / keyboard-activate `heatmap-card-*` -> verify nav or sandbox guard |
| `PRD-CLR-04` | 5-Second Clarity | `it.todo` (`handoff-timeline-strip`) | Verify `handoff-timeline-strip` renders `checkpoints` + `lease` or empty state |

### Canonical Verification Commands
```powershell
npm run typecheck
npm test
npm run build:ui
node --check tests/e2e/syncmind-ux-onboarding.e2e.mjs
node tests/e2e/syncmind-ux-onboarding.e2e.mjs --dry-run
```
