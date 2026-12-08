# SyncMind — Judge Quickstart & Verification Guide

SyncMind runs **100% natively on Atlassian Forge (`nodejs22.x`)** with **$0 LLM cost** and **zero external network egress** (*Runs on Atlassian* eligible).

---

## Option A: 30-Second Interactive Walkthrough (Zero Admin Setup Required)

1. Open **Apps -> SyncMind Control Plane** (`jira:globalPage`) from Jira's main sidebar (or open a Software space -> **SyncMind Control Plane** `jira:projectPage`).
2. Click **Run 4-Step Demo** to execute all 4 deterministic steps through the live backend kernel:
   - **Step 1 — Shared Dead-End Memory & Redaction:** Cursor acquires a cooperative lock, records a `DO_NOT_RETRY` Redis cluster dead-end, and SyncMind auto-redacts a leaked `ATATT3x...` token before storage.
   - **Step 2 — Conflict Guard & Handoff:** Demonstrates parallel-edit lock protection, agent handoff via compiled role context (`Raw -> Compiled tok` savings), and **Sibling Ticket Conflict** detection against `*-100`.
   - **Step 3 — Mid-Flight Drift Guard & Shadow Audit -> PASS:** Jira AC-3 + Confluence ADR v2 mutate `(J, C)`, stale-clock checkpoint flags `DRIFT`, and updated evidence produces a `100% PASS` Shadow Audit Receipt.
   - **Step 4 — Issue Reopen & 3-Lane Autopsy:** `Done -> Reopened` generates the 3-Lane Reopen Autopsy (`INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, `EVIDENCE_CONTRACT_GAP`).
3. Switch to the **Project Risk Heatmap** and **Linked Tickets Map** tabs (or click **Seed Sample Tickets** / **Reset Demo**) to inspect sharded storage cards and click-to-inspect dependency nodes.
4. Open any Jira issue and click **SyncMind Working Memory & Audit** (`jira:issuePanel`) or **SyncMind Memory** (`jira:issueContext`) to test **Run Shadow Audit**, **Preview Autopsy**, **Engine Details**, and **Copy PR Receipt Markdown**.

---

## Option B: Enable `rovo:mcp` for External Coding Agents (Cursor / Claude Code / Antigravity)

> **Important Atlassian Platform Note:** Forge `rovo:mcp` servers are installed **disabled by default** by Atlassian until an Organization Admin enables them.

1. Visit **https://admin.atlassian.com** -> **Apps** -> **Sites** -> **[Your Site]** -> **Connected apps** (or **AI & Agents** in the alternate org view).
2. Find **SyncMind** (`syncmind-mcp-server`) and toggle **Expose tools to MCP-compatible apps** ON.
3. Connect Cursor, Claude Code, or Antigravity via Atlassian OAuth to SyncMind's exact custom Forge `rovo:mcp` endpoint:
   `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`
   *(or click **Connect IDE / Agent** inside **SyncMind Control Plane** to copy the ready-to-paste starter prompt).*

---

## Confluence Spec Anchor Verification (Optional when Confluence is present)

1. Open any Confluence page and click the **SyncMind** byline item beneath the page title (live `dynamicProperties` displays `Tracked ADR vN`).
2. Enter a Jira key (e.g. `SYNC-101`) and click **Sync / Refresh Spec** to write `syncmind-spec-meta` without modifying Confluence page XML.
3. Linked Jira tickets display their live `PASS` / `DRIFT` / `BLOCKED` verdicts directly inside Confluence via the `syncmind-adr-link-state` Content Property.
