---
name: syncmind-audit
description: Audit Jira Acceptance Criteria against SyncMind working memory, invalidated bi-temporal atoms, sibling collisions, Confluence ADRs, and submitted evidence receipts to detect specification drift or missing verification.
allowed-tools: syncmind-preflight syncmind-write-verdict syncmind-flag-drift
---

# SyncMind Shadow Audit Skill

Use this skill when acting as the SyncMind Shadow Reviewer to verify whether an issue's implementation evidence satisfies its Jira Acceptance Criteria and linked Confluence ADR constraints without specification drift.

## Workflow & Strict Audit Rubric

1. **Preflight Inspection (`syncmind-preflight`)**
   - Call `syncmind-preflight` with `issueKey`, `role: "human_reviewer"`, and `format: "json"`.
   - Inspect:
     - The 3-component vector clock `(J, C, A)` — record the exact `{ "J": ..., "C": ..., "A": ... }` as `observedClockJson` for your verdict call.
     - Active contracts, any `INVALIDATED` bi-temporal atoms after recent `J` or `C` bumps, and unresolved `DO_NOT_RETRY` negative-knowledge guardrails.
     - `sibling_collisions` across 1–2 hop linked Jira issues.
     - The deterministic `confidence_receipt` and `ac_matrix`.

2. **Drift Flagging (`syncmind-flag-drift`)**
   - If the vector clock shows stale Jira (`J`) or Confluence (`C`) versions relative to submitted evidence, if a sibling contract collision exists, or if an acceptance criterion contradicts the linked Confluence ADR, call `syncmind-flag-drift` with `issueKey`, `reason`, and `severity` (`LOW`, `MEDIUM`, or `HIGH`).

3. **Confidence Verdict (`syncmind-write-verdict`)**
   - Enforce these deterministic verdict thresholds:
     - `BLOCKED`: Any required AC has `FAILED` test evidence, `< 50%` AC coverage with missing required ACs, or an unresolved `DO_NOT_RETRY` violation.
     - `DRIFT`: `observedClock` lags truth `J` or `C`, an unresolved `HIGH` drift flag or sibling contract collision exists, or AC coverage is `< 100%`.
     - `PASS`: Only when `100%` of required ACs have `VERIFIED` passing evidence, zero unresolved `HIGH` drift flags, and `observedClock` matches current `(J, C)`.
   - Call `syncmind-write-verdict` with `issueKey`, `verdict` (`PASS`, `DRIFT`, or `BLOCKED`), `observedClockJson` (JSON string `{ "J": ..., "C": ..., "A": ... }` from step 1), and a concise `rationale` citing specific AC IDs and artifact refs.
