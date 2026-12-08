---
name: syncmind-mcp-client
description: Cross-agent working memory protocol for Cursor, Claude Code, and Antigravity using SyncMind's Forge MCP server (https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c) to share leases, vector clocks, dead-ends, and evidence receipts across Jira issues.
---

# SyncMind Cross-Agent Working Memory Protocol

Use the SyncMind `rovo:mcp` server at `https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c` to eliminate cold-start context loss, prevent multi-agent file/issue collisions, and preserve negative knowledge (`DO_NOT_RETRY` failed attempts) when switching between Cursor, Claude Code, Antigravity, or Rovo.

## Mandatory 5-Step Agent Loop

All inputs below match the exact `manifest.yml` `rovo:mcp` tool schemas:

1. **Preflight (`syncmind-preflight`)**
   - Always call `syncmind-preflight` before editing files for a Jira issue.
   - Pass `issueKey`, `role` (`"implementer"` | `"model_handoff"` | `"human_reviewer"` | `"pm_drift"`), `format` (`"toon"` | `"json"`), optional `query`, `page`, and your passport fields: `client`, `model`, `sessionId`.
   - Read `do_not_retry_guardrails` and `sibling_collisions` first so you never repeat a dead-end or violate a sibling-ticket contract.

2. **Acquire Cooperative Lease (`syncmind-acquire-lease`)**
   - Call `syncmind-acquire-lease` with `issueKey`, `intent`, `ttlSeconds` (30–7200), `client`, `model`, `sessionId`.
   - If `status === "CONFLICT"`, stop or coordinate with the active holder rather than overwriting in-flight work.

3. **Checkpoint Working Memory (`syncmind-checkpoint`)**
   - After significant decisions, failed attempts, or milestones, call `syncmind-checkpoint`.
   - Pass `issueKey`, `leaseToken`, `summary`, `nextStep`, `filesTouchedJson` (JSON string array of paths), `atomsJson` (JSON string array of `{ kind, symbol, scope, statement, failure_reason? }`), `observedClockJson` (JSON string `{ "J": n, "C": n, "A": n }` from preflight), `client`, `model`, `sessionId`.
   - All secrets/tokens are automatically redacted before persistence.
   - If `drift_warning` indicates stale `J` (Jira AC changed) or `C` (Confluence ADR updated), re-run `syncmind-preflight`.

4. **Submit Evidence (`syncmind-submit-evidence`)**
   - Before marking work complete, submit deterministic test/artifact evidence mapped to each `ac_id` via `syncmind-submit-evidence`.
   - Pass `issueKey`, `leaseToken`, `evidenceJson` (JSON string array of `{ ac_id, claim, artifact_ref, test_command, test_result, confidence }`), `observedClockJson`, `client`, `model`, `sessionId`.
   - SyncMind computes an AC-to-Evidence Confidence Receipt (`PASS | DRIFT | BLOCKED`).

5. **Resolve Loop (`syncmind-resolve-loop`)**
   - Call `syncmind-resolve-loop` with `issueKey`, `resolutionSummary`, `outcome` (`"COMPLETED"` | `"HANDOFF"` | `"BLOCKED"`), `releaseLease` (`true` | `false`), `leaseToken`, `client`, `model`, `sessionId` to finalize the handoff or completion.
