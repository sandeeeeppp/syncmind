# SyncMind — Judge Quickstart & Verification Guide

SyncMind (`production [2.9.0]`) runs **100% natively on Atlassian Forge (`nodejs22.x`)** with **$0 LLM cost** and **zero external network egress** (*Runs on Atlassian* eligible), and supports both **Jira Light Mode and Jira Dark Mode** (`view.theme.enable()` + `@atlaskit/tokens` `--ds-*` tokens).

---

## Install on a Fresh Judge Site

1. Install via the Forge external **Sharing** link generated in Atlassian Developer Console (`https://developer.atlassian.com/console/myapps/e92f7179-53ac-43b6-b9e4-09f1a379474c/manage/distribution`, with Jira required + Confluence optional).
2. Or deploy directly from source to production:
   ```bash
   forge deploy -e production --non-interactive
   forge eligibility -e production --non-interactive
   ```

---

## Option A: 30-Second Interactive Walkthrough (Zero Admin Setup Required)

1. Open **Apps -> SyncMind Control Plane** (`jira:globalPage`) from Jira's main sidebar (or open any Software space -> **SyncMind Control Plane** `jira:projectPage`).
   - On `jira:globalPage`, SyncMind automatically discovers accessible Jira spaces (or starts cleanly in `SANDBOX` mode on a 0-space site with zero error banners).
2. Click **Run 4-Step Demo** to execute all 4 deterministic steps through the live backend kernel:
   - **Step 1 — Shared Dead-End Memory & Redaction:** Cursor acquires a cooperative lock, records a `DO_NOT_RETRY` Redis cluster dead-end, and SyncMind auto-redacts a leaked `ATATT3x...` token before storage.
   - **Step 2 — Conflict Guard & Handoff:** Demonstrates parallel-edit lock protection, agent handoff via compiled role context (`Raw -> Compiled tok` savings), and **Sibling Ticket Conflict** detection against `*-100`.
   - **Step 3 — Mid-Flight Drift Guard & Shadow Audit -> PASS:** Jira AC-3 + Confluence ADR v2 mutate `(J, C)`, stale-clock checkpoint flags `DRIFT`, and updated evidence produces a `100% PASS` Shadow Audit Receipt.
   - **Step 4 — Issue Reopen & 3-Lane Autopsy:** `Done -> Reopened` generates the 3-Lane Reopen Autopsy (`INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, `EVIDENCE_CONTRACT_GAP`).
3. Switch to the **Project Risk Heatmap** and **Linked Tickets Map** tabs (or click **Seed Sample Tickets** / **Reset Demo** inside any Jira space) to inspect sharded storage cards and click-to-inspect dependency nodes.
4. Open any Jira issue and click **SyncMind Working Memory & Audit** (`jira:issuePanel`) or **SyncMind Memory** (`jira:issueContext`) to test the inline composer (**`+ Dead-End`**, **`+ Decision`**, **`+ Evidence`** with live 11-rule Secret Guard and Polarity Conflict Guard), **Post Receipt to Jira Comment** (redacted ADF comment), **Run Shadow Audit**, **Preview Autopsy**, **Engine Details**, and **Copy PR Receipt Markdown**.

---

## Option B: Enable `rovo:mcp` for External Coding Agents (Cursor / Claude Code / Antigravity)

> **Important Atlassian Platform Notes:**
> - Forge `rovo:mcp` servers are installed **disabled by default** by Atlassian until an Organization Admin enables them.
> - **Dual Jira + Confluence Install Caveat:** If toggling MCP returns `"not allowed to expose its tools over the external MCP endpoint on this site"`, temporarily uninstall Confluence from the site (`forge uninstall --product confluence ...`), toggle **Disable -> Enable** on `Expose tools to MCP-compatible apps` in `admin.atlassian.com`, then reinstall Confluence.

1. Visit **https://admin.atlassian.com** -> **Apps** -> **Sites** -> **[Your Site]** -> **Connected apps** (or **AI & Agents** in the alternate org view).
2. Find **SyncMind** (`syncmind-mcp-server`) and toggle **Expose tools to MCP-compatible apps** ON.
3. Connect **Cursor**, **Claude Code**, **Antigravity (`agy`)**, or **VS Code** via Atlassian OAuth to SyncMind's exact custom Forge `rovo:mcp` endpoint:
   `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`
   *(or click **Connect IDE / Agent** inside **SyncMind Control Plane** for 1-click URI launchers, CLI commands, and `.cursorrules` / `CLAUDE.md` rule copy).*

---

## Confluence Spec Anchor Verification (Optional when Confluence is present)

1. Open any Confluence page and click the **SyncMind** byline item beneath the page title (live `dynamicProperties` displays `Tracked ADR vN`).
2. Enter a Jira key (e.g. `SYNC-101`) and click **Sync / Refresh Spec** to write `syncmind-spec-meta` without modifying Confluence page XML.
3. Linked Jira tickets display their live `PASS` / `DRIFT` / `BLOCKED` verdicts directly inside Confluence via the `syncmind-adr-link-state` Content Property.
