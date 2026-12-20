# SyncMind — Judge Quickstart & Verification Guide

SyncMind (`production [3.0.0]`) runs **100% natively on Atlassian Forge (`nodejs22.x`)** with **$0 LLM cost** and **zero external network egress** (*Runs on Atlassian* eligible), and supports both **Jira Light Mode and Jira Dark Mode** (`view.theme.enable()` + `@atlaskit/tokens` `--ds-*` tokens).

---

## Install on a Fresh Judge Site

1. **1-Click Public Install (Recommended — Jira required + Confluence optional):**
   [Install SyncMind via Forge Distribution Sharing](https://developer.atlassian.com/console/install/e92f7179-53ac-43b6-b9e4-09f1a379474c?signature=AYABeK17ovy0HFTZtbsFGg8fAYUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBymoM85Jz4Bu2M%2Fs%2BQBIBJgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIZGQcR4rNpMaG8pWgIBEIA72qRhMAO44LC1k47%2B3JWLhPM7BrHTErdYkmfCDKLRJBver1KzQyyLUthg79Q53X3SvBARWHgrwbQVFFUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGR2yszIYnOqibVivrPj319AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMffPk8Z8rqE2wWdpBAgEQgDvjKqtZhB7Nuw939RwQQMYI41cIyPMaS2NOhKMM%2FsRZpGQa29JjHPak95TMVMcP1mBCvgMTTclSMVoyzgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbZK2QiAUKMwlZ3lJTJztnAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxf%2FZ9W15YA8jkg2AMCARCAOwNdnYlYWAtRM5rE%2BaGdJ8FfwSVZQQxzjQH6PCcO%2BwZblZceX8zyGbVX%2BRY4oYX5hTHpvo5DieUE%2BnDiAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIjq3OUL61GNS4sZ2NEo%2BlD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIUCJS4RNGv3kiNq6jqJlKrPjpKYWpLc2Fz1PJloibUfh0s6PpG9OTA%2FqclAJycG7m8OEi5FMHp%2BU%2BQnMkZL8lzLec%3D&product=jira&product=confluence)
2. Or deploy directly from source to production:
   ```bash
   forge deploy -e production --non-interactive
   forge eligibility -e production --non-interactive
   ```

---

## Option A: 30-Second Interactive Walkthrough (Zero Admin Setup Required)

1. Open **Apps -> SyncMind Control Plane** (`jira:globalPage`) from Jira's main sidebar (or open any Software space -> **SyncMind Control Plane** `jira:projectPage`).
   - On `jira:globalPage`, SyncMind automatically discovers accessible Jira spaces (or starts cleanly in `SANDBOX` mode on a 0-space site with zero error banners).
   - Inspect the plain-English status banner, KPI tiles, and clickable **Project Risk Heatmap** / **Linked Tickets Map** tabs.
2. Click **`?` / `Start 30s Tour`** (or open **`Connect IDE / Agent`** and switch to the **`4-Step Tour`** tab inside the frosted slide-over drawer) to run all 4 deterministic steps through the live backend kernel:
   - **Step 1 — Shared Dead-End Memory & Redaction:** Cursor acquires a cooperative lock, records a `DO_NOT_RETRY` Redis cluster dead-end, and SyncMind auto-redacts a leaked `ATATT3x...` token before storage.
   - **Step 2 — Conflict Guard & Handoff:** Demonstrates parallel-edit lock protection, agent handoff via role-budgeted context pruning (`Raw -> Compiled` token savings, e.g. `294` vs `1,871` raw issue-memory tokens = ~84% pruned in the `human_reviewer` lens), and **Sibling Ticket Conflict** detection against `*-100`.
   - **Step 3 — Mid-Flight Drift Guard & Shadow Audit -> PASS:** Jira AC-3 + Confluence ADR v2 mutate `(J, C)`, stale-clock checkpoint flags `DRIFT`, and updated evidence produces a `100% PASS` Shadow Audit Receipt.
   - **Step 4 — Issue Reopen & 3-Lane Autopsy:** `Done -> Reopened` generates the 3-Lane Reopen Autopsy (`INTENT_SPEC_DRIFT`, `AGENT_COLLISION_HANDOFF`, `EVIDENCE_CONTRACT_GAP`).
3. Switch between **Project Risk Heatmap** and **Linked Tickets Map** (or use **Seed Sample Tickets** / **Reset Demo** inside any Jira space) to inspect sharded storage cards and click-to-inspect dependency nodes enriched via Teamwork Graph (`jiraSpaceWorkItems` and `confluencePageContributors` via `api.asUser()`).
4. Open any Jira issue and click **SyncMind Working Memory & Audit** (`jira:issuePanel`) or **SyncMind Memory** (`jira:issueContext`) to explore the 3 focused tabs:
   - **`Checklist & Actions`:** Editorial Status Card, collapsible **Live Spec-Change Guard** alerts, inline Memory Composer (**`+ Dead-End`**, **`+ Decision`**, **`+ Evidence`** with live 11-Rule Secret Guard and Polarity Conflict Guard), **`Run Shadow Audit`**, **`Post Receipt to Jira Comment`** (clean redacted native ADF comment), **`Copy PR Receipt Markdown`**, and collapsed-by-default **`Engine Details`**.
   - **`Memory & Handoffs`:** Visual **Agent Handoff Timeline**, Known Dead-Ends (`DO_NOT_RETRY`), and active Contracts/Decisions.
   - **`Dependencies & Reopen`:** Softened interactive **Linked Tickets Map** (`BlastRadiusSvg` with human contributor display names and zoom controls) + **`Preview Autopsy`**.

---

## Option B: Enable `rovo:mcp` for External Coding Agents (Cursor / Claude Code / Antigravity / VS Code)

> **Important Atlassian Platform Notes:**
> - Forge `rovo:mcp` servers are installed **disabled by default** by Atlassian until an Organization Admin enables them.
> - **Dual Jira + Confluence Install Caveat:** If toggling MCP returns `"not allowed to expose its tools over the external MCP endpoint on this site"`, temporarily uninstall Confluence from the site (`forge uninstall --product confluence ...`), toggle **Disable -> Enable** on `Expose tools to MCP-compatible apps` in `admin.atlassian.com`, then reinstall Confluence.

1. Visit **https://admin.atlassian.com** -> **Apps** -> **Sites** -> **[Your Site]** -> **Connected apps** (or **AI & Agents** in the alternate org view).
2. Find **SyncMind** (`syncmind-mcp-server`) and toggle **Expose tools to MCP-compatible apps** ON.
3. Click **`Connect IDE / Agent`** inside **SyncMind Control Plane** to open the frosted slide-over drawer (2×2 **Cursor** / **Claude Code** / **Antigravity** / **VS Code** launchers, CLI commands, and 1-click `.cursorrules` / `CLAUDE.md` copy), or connect directly via Atlassian OAuth to SyncMind's custom Forge `rovo:mcp` endpoint:
   `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`

---

## Confluence Spec Anchor Verification (Optional when Confluence is present)

1. Open any Confluence page and click the **SyncMind** byline item beneath the page title (live `dynamicProperties` displays `Tracked ADR vN`).
2. Enter a Jira key (e.g. `KAN-1`) and click **Sync / Refresh Spec** to store the `pageId + version + title` spec fingerprint in the `syncmind-spec-meta` Content Property without modifying Confluence page XML.
3. Every published Confluence version bump triggers `avi:confluence:updated:page`, increments vector-clock `C`, and displays live `PASS` / `DRIFT` / `BLOCKED` verdicts for all **`Linked Issues`** directly inside Confluence via the `syncmind-adr-link-state` Content Property.
