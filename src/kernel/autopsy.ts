import type { IssueMemoryState, ReopenAutopsy, ReopenAutopsyLane } from './types';

const DONE_STATUS_PATTERN = /^(done|closed|resolved|completed|verified)$/i;
const ACTIVE_STATUS_PATTERN = /^(to do|open|reopened|in progress|in review|blocked)$/i;

export function isReopenTransition(fromStatus?: string, toStatus?: string): boolean {
  if (!fromStatus || !toStatus) return false;
  return DONE_STATUS_PATTERN.test(fromStatus.trim()) && ACTIVE_STATUS_PATTERN.test(toStatus.trim());
}

/**
 * Generates a deterministic 3-Lane Reopen Autopsy:
 * - Lane 1: Intent / Spec Drift (Jira J / Confluence C / drift flags)
 * - Lane 2: Agent Collision / Handoff Loss (multiple sessions, lease conflicts, dead-ends)
 * - Lane 3: Evidence / Contract Gap (missing/failed ACs, low coverage, BLOCKED/DRIFT verdict)
 */
export function buildReopenAutopsy(
  state: IssueMemoryState,
  fromStatus: string,
  toStatus: string,
  nowIso: string = new Date().toISOString()
): ReopenAutopsy {
  // Lane 1: Intent / Spec Drift
  const lane1Findings: string[] = [];
  if (state.clock.J > 1) {
    lane1Findings.push(`Jira epoch advanced to J=${state.clock.J} (AC/description mutations observed).`);
  }
  if (state.clock.C > 0) {
    lane1Findings.push(`Linked Confluence spec/ADR version at C=${state.clock.C}.`);
  }
  if (state.drift_flags.length > 0) {
    lane1Findings.push(`${state.drift_flags.length} drift flag(s) recorded: ${state.drift_flags[state.drift_flags.length - 1].reason}`);
  }
  if (state.last_receipt && (state.last_receipt.stale_dimensions.includes('J') || state.last_receipt.stale_dimensions.includes('C'))) {
    lane1Findings.push(`Last audit ran against stale truth dimensions: [${state.last_receipt.stale_dimensions.join(', ')}].`);
  }
  const lane1: ReopenAutopsyLane = {
    lane: 'INTENT_SPEC_DRIFT',
    severity:
      state.drift_flags.some((f) => f.severity === 'HIGH') ||
      Boolean(state.last_receipt?.stale_dimensions.length)
        ? 'HIGH'
        : lane1Findings.length > 0
          ? 'MEDIUM'
          : 'NONE',
    findings: lane1Findings.length > 0 ? lane1Findings : ['No Jira/Confluence spec drift signals detected.']
  };

  // Lane 2: Agent Collision / Handoff Loss
  const lane2Findings: string[] = [];
  const distinctSessions = new Set(state.checkpoints.map((cp) => cp.passport.session_id));
  const distinctClients = new Set(state.checkpoints.map((cp) => `${cp.passport.client}/${cp.passport.model}`));
  if (distinctSessions.size > 1) {
    lane2Findings.push(
      `Multiple agent sessions touched issue (${distinctSessions.size} sessions across ${Array.from(distinctClients).join(', ')}).`
    );
  }
  const deadEnds = state.atoms.filter((a) => a.status === 'DO_NOT_RETRY');
  if (deadEnds.length > 0) {
    const repeated = deadEnds.filter((d) => (d.failure_count ?? 1) > 1);
    if (repeated.length > 0) {
      lane2Findings.push(`${repeated.length} DO_NOT_RETRY dead-end(s) were retried across handoffs.`);
    } else {
      lane2Findings.push(`${deadEnds.length} recorded negative-knowledge dead-end(s) on file.`);
    }
  }
  if (state.lease) {
    lane2Findings.push(
      `Active/residual lease held by ${state.lease.holder.client}/${state.lease.holder.model} (session=${state.lease.holder.session_id}).`
    );
  }
  const lane2: ReopenAutopsyLane = {
    lane: 'AGENT_COLLISION_HANDOFF',
    severity:
      deadEnds.some((d) => (d.failure_count ?? 1) > 1)
        ? 'HIGH'
        : distinctSessions.size > 1
          ? 'MEDIUM'
          : lane2Findings.length > 0
            ? 'LOW'
            : 'NONE',
    findings: lane2Findings.length > 0 ? lane2Findings : ['Single-session execution without handoff collision.']
  };

  // Lane 3: Evidence / Contract Gap
  const lane3Findings: string[] = [];
  const receipt = state.last_receipt;
  if (!receipt) {
    lane3Findings.push('Issue closed without a SyncMind AC-to-Evidence Confidence Receipt.');
  } else {
    if (receipt.verdict !== 'PASS') {
      lane3Findings.push(`Last Confidence Receipt verdict was ${receipt.verdict} (coverage=${receipt.coverage_score}%).`);
    }
    if (receipt.missing_acs.length > 0) {
      lane3Findings.push(`Missing evidence for acceptance criteria: ${receipt.missing_acs.join(', ')}.`);
    }
    if (receipt.failed_acs.length > 0) {
      lane3Findings.push(`Failed test evidence on: ${receipt.failed_acs.join(', ')}.`);
    }
  }
  const lane3: ReopenAutopsyLane = {
    lane: 'EVIDENCE_CONTRACT_GAP',
    severity:
      !receipt || receipt.verdict === 'BLOCKED' || (receipt?.failed_acs.length ?? 0) > 0
        ? 'HIGH'
        : receipt.verdict === 'DRIFT'
          ? 'MEDIUM'
          : 'NONE',
    findings: lane3Findings.length > 0 ? lane3Findings : ['All acceptance criteria had passing evidence receipts.']
  };

  const severityRank = { HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 } as const;
  const sortedLanes = [lane1, lane2, lane3].sort(
    (a, b) => severityRank[b.severity] - severityRank[a.severity]
  );
  const topLane = sortedLanes[0];

  const primaryCause =
    topLane.severity === 'NONE'
      ? `Reopened (${fromStatus} -> ${toStatus}) with no prior SyncMind fault flags.`
      : `${topLane.lane}: ${topLane.findings[0]}`;

  const recommendedActions: string[] = [
    'Run syncmind-preflight with role="model_handoff" before resuming work.',
    ...(lane1.severity !== 'NONE'
      ? ['Re-sync Jira Acceptance Criteria and linked Confluence ADR version before implementation.']
      : []),
    ...(lane2.severity !== 'NONE'
      ? ['Acquire a fresh advisory lease and review all DO_NOT_RETRY guardrails.']
      : []),
    ...(lane3.severity !== 'NONE'
      ? ['Submit passing test evidence for missing/failed ACs and run Shadow Reviewer audit.']
      : [])
  ];

  return {
    autopsy_id: `autopsy_${state.issue_key}_${state.reopen_autopsies.length + 1}_${state.clock.J}`,
    issue_key: state.issue_key,
    triggered_at: nowIso,
    from_status: fromStatus,
    to_status: toStatus,
    clock: { ...state.clock },
    lanes: [lane1, lane2, lane3],
    primary_cause: primaryCause,
    recommended_actions: recommendedActions
  };
}
