# SyncMind — 3-Minute Demo Video Script (`0:00–3:30`)

> **Target Length:** 3 minutes 15 seconds (strictly under Codegeist 2026's 5-minute ceiling).  
> **Tone:** Direct, click-by-click engineering walkthrough. No buzzwords.

---

## `0:00 – 0:30` | The Problem & Control Plane Cold-Start

- **Screen:** Jira sidebar -> click **Apps -> SyncMind Control Plane** (`jira:globalPage`).
- **Click:** Highlight the top KPI bar (`Tracked Issues`, `Active Agent Locks`, `Shared Dead-End Memory`, `Drift & Reopen Guards`) and the `$0 LLM · Zero External Egress` + `Runs on Atlassian Ready` badges.
- **Voiceover:**
  > "Teams switch between Cursor, Claude Code, and Rovo on the same Jira ticket, while PMs edit Acceptance Criteria or Confluence ADRs mid-flight. Every handoff loses dead-ends, triggers silent spec drift, or leaves unverified PRs. SyncMind turns Jira, Confluence, Teamwork Graph, and Forge KVS into a deterministic working memory kernel at $0 LLM cost inside Forge."

---

## `0:30 – 1:25` | 1-Click 4-Step Interactive Demo (Zero Setup)

- **Screen:** Inside **SyncMind Control Plane**, click **Run 4-Step Demo**.
- **Click `Step 1`:** Point to the **What Happened** log: Cursor acquires a cooperative lock, hits a Redis `CROSSSLOT` dead-end saved as `DO_NOT_RETRY`, and SyncMind scrubs a leaked `ATATT3x...` token (`Secrets Scrubbed: 2`) before writing to KVS.
- **Click `Step 2`:** Show Claude Code's parallel lock attempt returning `CONFLICT`, then receiving the `HANDOFF` lens (`DO_NOT_RETRY` preserved) and flagging a **Sibling Collision Detected** banner against `*-100`.
- **Click `Step 3`:** Show Jira AC-3 + Confluence ADR v2 incrementing `(J, C)` to `(2, 2)`, catching stale work (`DRIFT 67%`), then updating tests to reach `PASS (100%)` in the **Shadow Audit Receipt** table.
- **Click `Step 4`:** Show `Done -> Reopened` automatically generating the **3-Lane Reopen Autopsy** (`INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, `EVIDENCE_CONTRACT_GAP`) and expand **Engine Details** to show TOON token savings (`Raw -> Compiled tok`).
- **Click:** Briefly switch to **Project Risk Heatmap** and **Linked Tickets Map**, clicking a graph node to show the node inspector.

---

## `1:25 – 2:20` | Live Jira + Confluence Drift Guard & Dark Mode

- **Screen:** Open live Jira issue `SYNC-1` (with linked Confluence page `DR-001 Token Spec`).
- **Click:** Open **SyncMind Memory** (`jira:issueContext` right rail) and **SyncMind Working Memory & Audit** (`jira:issuePanel`). Point to `Drift Clock (J:2, C:2, A:...)` and the **Mid-Flight Drift Guard** banner.
- **Action (Confluence):** Switch tab to Confluence page `DR-001 Token Spec`, click the **SyncMind** byline item beneath the title (`SyncMind · v2 (1 linked)`), show live `PASS`/`DRIFT`/`BLOCKED` tags and click **Sync / Refresh Spec** (updates `syncmind-spec-meta` Content Property without modifying page XML).
- **Action (Jira Dark Mode):** Toggle Jira theme to **Dark Mode** in the profile menu; show `SyncMind Working Memory & Audit` and the Blast Radius SVG cleanly adapting via `view.theme.enable()` and `--ds-*` tokens with zero clipping alongside Rovo Chat.

---

## `2:20 – 2:55` | Rovo Shadow Reviewer & PR Receipt Markdown

- **Screen:** Back on `SYNC-1` -> **SyncMind Working Memory & Audit** panel.
- **Click:** Click **Run Shadow Audit** -> show deterministic **Shadow Audit Receipt (AC Proof)** table (`AC-1..AC-3`, confidence, evidence refs) and Rovo Shadow Reviewer side panel.
- **Click:** Click **Copy PR Receipt Markdown** (and show either clipboard confirmation or selectable fallback box), then click **Preview Autopsy** to show non-mutating dry-run inspection.

---

## `2:55 – 3:30` | External IDE MCP Handoff & Close

- **Screen:** Return to **SyncMind Control Plane** -> click **Connect IDE / Agent**.
- **Click:** Highlight the Forge `rovo:mcp` endpoint `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` and click **Copy Starter Prompt**.
- **Screen (IDE / Terminal):** Briefly show an external IDE agent (Cursor / Claude Code) calling `syncmind-preflight` -> `syncmind-acquire-lease` -> `syncmind-checkpoint` -> `syncmind-submit-evidence` over Atlassian OAuth MCP, and refresh `SYNC-1` in Jira to show the updated checkpoint and `PASS` receipt.
- **Voiceover:**
  > "Every agent—whether Cursor, Claude Code, Antigravity, or Atlassian Rovo—shares one fail-closed, secret-scrubbed working memory and AC proof trail, running 100% natively on Atlassian Forge."
