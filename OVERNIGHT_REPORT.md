# SyncMind Overnight Verification & Status Report

**Environment:** `development` (`v3.3.0`) on `https://one-atlas-gpnz.atlassian.net` (Major Version `3`, `Up-to-date` across Jira & Confluence, **Runs on Atlassian** eligible)  
**Target Forge MCP Endpoint:** `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`

---

## 1. Exact External `rovo:mcp` Blocker (Ready for 1-Click Run in Morning)

During automated OAuth 2.1 testing against `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`:
1. RFC 9728 protected-resource discovery (`https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c`) and Dynamic Client Registration at `https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3/dcr/register` succeeded cleanly.
2. The logged-in browser agent (`webview_browser`) opened `https://auth.atlassian.com/consent`, selected `one-atlas-gpnz.atlassian.net`, and clicked **Accept**. `POST https://auth.atlassian.com/authorize/resume` returned **HTTP 302** to the local callback (`http://localhost:<port>/callback?code=...&state=...`).
3. **Hard Sandbox Blocker:** The IDE's sandboxed `webview_browser` aborted both loopback HTTP redirect attempts (`127.0.0.1` and `localhost`) with **`net::ERR_ABORTED`**, and redacted the `code`/`state` query parameters in network logs.

### How to Complete the Live External MCP Run in 10 Seconds
Run the reusable gitignored script (`scripts/e2e-mcp-live.mjs`) with `--open` so your regular desktop Chrome handles the `http://localhost` callback natively:

```powershell
node scripts/e2e-mcp-live.mjs --open
```

After you click **Accept** in Chrome, inspect `forge logs -e development --since 10m` and check these two known Forge `rovo:mcp` caveats:
- **Dual-Install Jira + Confluence Toggle Caveat:** If `TOOLS_LIST` returns an error like `"not allowed to expose its tools over the external MCP endpoint on this site"`, temporarily run `forge uninstall --product confluence -e development -s one-atlas-gpnz.atlassian.net`, toggle **Disable -> Enable** on `Expose tools to MCP-compatible apps` in `admin.atlassian.com`, re-run `node scripts/e2e-mcp-live.mjs --open`, then reinstall Confluence.
- **`asUser()` Consent & KVS Partition Check:** Confirm no `asUser()` remote consent errors appear in `forge logs` and verify that checkpoints/redactions/evidence written via MCP show up directly on `SYNC-1` inside Jira (`SyncMind Working Memory & Audit`).

---

## 2. Verified Live Components (`forge logs` UTC Evidence)

| Component | Status | Verified Runtime Proof (`forge logs` UTC / Live UI) |
|---|---|---|
| **Local Checks & Deploy (`v3.3.0`)** | **PASS** | `tsc --noEmit`, Vitest (`4` files, `32/32` mocked unit/integration tests), `vite build` (`static/syncmind-ui/dist`), `forge lint` (`No issues found`), `forge eligibility` (*Runs on Atlassian* eligible). |
| **UX Polish + 1-Click `jira:globalPage`** | **PASS** | `Apps -> SyncMind Control Plane` loads `Space SYNC`; right-rail `SyncMind Memory` wraps cleanly beside Rovo Chat (`Drift Clock`, `Do Not Retry`, `Lock`, action buttons). Primary UI copy stripped of internal algorithm jargon. |
| **Live Jira Triggers (AC Edit & Reopen Autopsy)** | **PASS** | `2026-12-08T18:31:36.606Z [SyncMind][JiraTrigger]` (`SYNC-1` `J: 1 -> 2`); `2026-12-08T19:33:29.187Z [SyncMind][JiraTrigger]` (`SYNC-2` `Done -> In Progress`, `J: 2 -> 3`, `autopsyId: "autopsy_SYNC-2_1_3"`). |
| **Live Teamwork Graph (`syncmind_spaceWorkItems` + `syncmind_pageContributors`)** | **PASS** | Fixed 3 live TWG schema/operation issues (`jiraWorkItem` -> `jiraSpaceWorkItems`, `title` -> `summary`, `[company]_[operation]` naming). Confirmed live at `2026-12-08T19:29:33.458Z`: `twgUsed: true`, `contribStatus: "HTTP 200"`, `neighborCount: 3`. |
| **Live Confluence Trigger & Spec Anchor (`C=2`)** | **PASS** | `2026-12-08T18:46:22.124Z [SyncMind][ConfluenceTrigger]` (`DR-001 Token Spec`, page `3866625`, `version: 2`, `confluenceSyncDegraded: false`); linked on `SYNC-1` -> live `clock: (J:2, C:2, A:0)`. |
| **Live Rovo Shadow Reviewer Actions** | **PASS** | `2026-12-08T19:35:55.703Z [SyncMind][ShadowVerdict]` (`BLOCKED`), `2026-12-08T19:36:56.018Z [SyncMind][FlagDrift]` (`HIGH`, `drift_SYNC-1_4`). |
| **Sharded `@forge/kvs` Queries (`SyncMind Control Plane`)** | **PASS** | Live `ForgeKvsStore.queryBeginsWith('idx:SYNC:')` returned `SYNC-1` (`TRACKED ISSUES: 1`) with zero `ERROR` or `WARN` lines in the 2-hour `forge logs` trace. |
