import { isLeaseExpired } from './lease';
import { detectPolarityConflict, jaccardSimilarity, tokenizeText } from './memory';
import { redactDeep } from './redactor';
import { compareClocks } from './vector-clock';
import type {
  AcCoverageRow,
  AcceptanceCriterion,
  AgentPassport,
  AuditVerdict,
  ConfidenceReceipt,
  EvidenceItem,
  IssueMemoryState,
  MemoryAtom,
  NeighborCollision,
  VectorClock
} from './types';

/**
 * Extracts structured Acceptance Criteria from Jira description text or ADF JSON.
 */
export function extractAcceptanceCriteria(descriptionOrAdf: unknown): AcceptanceCriterion[] {
  const plain = flattenAdfToText(descriptionOrAdf);
  if (!plain.trim()) return [];

  const lines = plain.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const criteria: AcceptanceCriterion[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    // Explicit AC-1: ... or [AC-2] ...
    const explicit = /^(?:\[?(AC[-_ ]?\d+)\]?\s*[:\-–.]?\s+)(.+)$/i.exec(line);
    if (explicit) {
      const id = explicit[1].toUpperCase().replace(/[ _]/g, '-');
      const text = explicit[2].trim();
      if (text && !seen.has(id)) {
        seen.add(id);
        criteria.push({ id, text, required: true });
      }
      continue;
    }

    // Bullet/numbered criteria lines
    const bullet = /^(?:[-*•]|\d+[.)]|\[[ xX]\])\s+(.+)$/.exec(line);
    if (bullet) {
      const text = bullet[1].trim();
      if (text.length >= 8) {
        const id = `AC-${criteria.length + 1}`;
        if (!seen.has(id)) {
          seen.add(id);
          criteria.push({ id, text, required: true });
        }
      }
    }
  }

  return criteria;
}

export function flattenAdfToText(input: unknown): string {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return '';
  if (Array.isArray(input)) {
    return input.map((item) => flattenAdfToText(item)).filter(Boolean).join('\n');
  }
  const node = input as Record<string, unknown>;
  if (typeof node.text === 'string') {
    return node.text;
  }
  if (Array.isArray(node.content)) {
    const sep = node.type === 'paragraph' || node.type === 'listItem' || node.type === 'heading' ? '\n' : ' ';
    return node.content.map((c) => flattenAdfToText(c)).filter(Boolean).join(sep);
  }
  return '';
}

export interface EvaluateReceiptOptions {
  observedClock?: VectorClock;
  auditor: AgentPassport;
  nowIso?: string;
}

/**
 * Deterministic AC-to-Evidence Confidence Receipt evaluator ($0 LLM cost).
 * Produces PASS | DRIFT | BLOCKED with exact coverage matrix.
 */
export function evaluateConfidenceReceipt(
  state: IssueMemoryState,
  options: EvaluateReceiptOptions
): ConfidenceReceipt {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const sanitizedEvidence = redactDeep(state.evidence).value;

  const acList: AcceptanceCriterion[] =
    state.acceptance_criteria.length > 0
      ? state.acceptance_criteria
      : [{ id: 'AC-1', text: state.issue_summary || `Verify ${state.issue_key}`, required: true }];

  const evidenceByAc = new Map<string, EvidenceItem[]>();
  for (const ev of Array.isArray(sanitizedEvidence) ? sanitizedEvidence : []) {
    if (!ev || typeof ev !== 'object') continue;
    const rawAcId = typeof ev.ac_id === 'string' ? ev.ac_id.trim().toUpperCase() : '';
    if (!rawAcId) continue;
    const normalizedEv: EvidenceItem = {
      ...ev,
      ac_id: rawAcId,
      claim: typeof ev.claim === 'string' ? ev.claim : String(ev.claim ?? ''),
      artifact_ref: typeof ev.artifact_ref === 'string' && ev.artifact_ref.trim()
        ? ev.artifact_ref
        : 'unreferenced-artifact'
    };
    const list = evidenceByAc.get(rawAcId) ?? [];
    list.push(normalizedEv);
    evidenceByAc.set(rawAcId, list);
  }

  const missingAcs: string[] = [];
  const failedAcs: string[] = [];
  const acMatrix: AcCoverageRow[] = [];

  for (const ac of acList) {
    const key = ac.id.trim().toUpperCase();
    const matches = evidenceByAc.get(key) ?? [];
    if (matches.length === 0) {
      if (ac.required) missingAcs.push(ac.id);
      acMatrix.push({
        ac_id: ac.id,
        requirement: ac.text,
        status: 'MISSING',
        evidence_refs: [],
        confidence: 0
      });
      continue;
    }

    const hasFail = matches.some((m) => m.test_result === 'FAIL');
    const hasPass = matches.some((m) => m.test_result === 'PASS' || !m.test_result);
    const avgConfidence =
      matches.reduce((sum, m) => {
        const numeric = Number(m.confidence);
        const safeConf = Number.isFinite(numeric) ? numeric : 0.85;
        return sum + Math.max(0, Math.min(1, safeConf));
      }, 0) / matches.length;

    if (hasFail && !hasPass) {
      failedAcs.push(ac.id);
      acMatrix.push({
        ac_id: ac.id,
        requirement: ac.text,
        status: 'FAILED',
        evidence_refs: matches.map((m) => m.artifact_ref),
        confidence: Number(avgConfidence.toFixed(2))
      });
    } else if (hasFail || avgConfidence < 0.7) {
      acMatrix.push({
        ac_id: ac.id,
        requirement: ac.text,
        status: 'PARTIAL',
        evidence_refs: matches.map((m) => m.artifact_ref),
        confidence: Number(avgConfidence.toFixed(2))
      });
    } else {
      acMatrix.push({
        ac_id: ac.id,
        requirement: ac.text,
        status: 'VERIFIED',
        evidence_refs: matches.map((m) => m.artifact_ref),
        confidence: Number(avgConfidence.toFixed(2))
      });
    }
  }

  const verifiedWeight = acMatrix.reduce((acc, row) => {
    if (row.status === 'VERIFIED') return acc + 1;
    if (row.status === 'PARTIAL') return acc + 0.5;
    return acc;
  }, 0);
  const coverageScore = Math.round((verifiedWeight / Math.max(1, acMatrix.length)) * 100);

  const staleDimensions = options.observedClock
    ? compareClocks(options.observedClock, state.clock).stale_dimensions
    : [];

  const hasTruthStale = staleDimensions.includes('J') || staleDimensions.includes('C');
  const hasUnresolvedDrift = state.drift_flags.some((f) => !f.resolved && f.severity === 'HIGH');

  let verdict: AuditVerdict = 'PASS';
  if (failedAcs.length > 0 || (missingAcs.length > 0 && coverageScore < 50)) {
    verdict = 'BLOCKED';
  } else if (hasTruthStale || hasUnresolvedDrift || missingAcs.length > 0 || coverageScore < 100) {
    verdict = 'DRIFT';
  }

  const summary =
    verdict === 'PASS'
      ? `All ${acMatrix.length} acceptance criteria verified (100% coverage) at clock (J:${state.clock.J}, C:${state.clock.C}, A:${state.clock.A}).`
      : verdict === 'DRIFT'
        ? `Drift detected: coverage=${coverageScore}%, missing=[${missingAcs.join(', ')}], stale=[${staleDimensions.join(', ')}].`
        : `Blocked: failed=[${failedAcs.join(', ')}], missing=[${missingAcs.join(', ')}], coverage=${coverageScore}%.`;

  return {
    receipt_id: `rcpt_${state.issue_key}_${state.clock.J}_${state.clock.C}_${state.clock.A}`,
    issue_key: state.issue_key,
    verdict,
    coverage_score: coverageScore,
    clock_at_audit: { ...state.clock },
    stale_dimensions: staleDimensions,
    missing_acs: missingAcs,
    failed_acs: failedAcs,
    ac_matrix: acMatrix,
    summary,
    auditor: options.auditor,
    created_at: nowIso
  };
}

/**
 * Detects deterministic sibling-ticket collisions across 1-2 hop neighbor states:
 * 1. Conflicting active CONTRACT/DECISION atoms on overlapping normalized_key or symbol/scope
 * 2. Active unexpired cooperative leases touching overlapping files/scopes
 * 3. Neighbor issues currently in BLOCKED or DRIFT verdict state
 */
export function detectNeighborCollisions(
  localState: IssueMemoryState,
  neighborStates: Array<{ state: IssueMemoryState; hop: 1 | 2 }>,
  nowIso: string = new Date().toISOString()
): NeighborCollision[] {
  const collisions: NeighborCollision[] = [];
  const seenIds = new Set<string>();

  const localContracts = localState.atoms.filter(
    (a) => a.status === 'ACTIVE' && (a.kind === 'CONTRACT' || a.kind === 'DECISION')
  );
  const localFiles = new Set<string>([
    ...localState.checkpoints.flatMap((c) => c.files_touched.map((f) => f.trim().toLowerCase())),
    ...localState.atoms
      .filter((a) => a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY')
      .map((a) => a.scope.trim().toLowerCase())
  ]);

  const pushUnique = (item: NeighborCollision) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    collisions.push(item);
  };

  for (const { state: neighbor, hop } of neighborStates) {
    if (neighbor.issue_key === localState.issue_key) continue;

    // 1. Neighbor BLOCKED or DRIFT verdict
    const nVerdict = neighbor.last_receipt?.verdict;
    if (nVerdict === 'BLOCKED' || nVerdict === 'DRIFT') {
      pushUnique({
        id: `col_${neighbor.issue_key}_verdict_${nVerdict}`,
        neighbor_key: neighbor.issue_key,
        hop,
        kind: 'NEIGHBOR_BLOCKED_OR_DRIFT',
        severity: nVerdict === 'BLOCKED' ? 'HIGH' : 'MEDIUM',
        summary: `Linked ${hop}-hop sibling ${neighbor.issue_key} is ${nVerdict}: ${neighbor.last_receipt?.summary ?? neighbor.issue_summary}`
      });
    }

    // 2. Contract/decision divergence on matching (symbol, scope) or symbol with low Jaccard
    const neighborContracts: MemoryAtom[] = neighbor.atoms.filter(
      (a) => a.status === 'ACTIVE' && (a.kind === 'CONTRACT' || a.kind === 'DECISION')
    );
    for (const localAtom of localContracts) {
      for (const nAtom of neighborContracts) {
        // Ignore issue-local loop resolution markers (e.g. symbol "loop.completed" scoped to each ticket's own issueKey)
        if (/^loop\./i.test(localAtom.symbol.trim()) && /^loop\./i.test(nAtom.symbol.trim())) {
          continue;
        }
        const sameKey = localAtom.normalized_key === nAtom.normalized_key;
        const sameSymbol = localAtom.symbol.trim().toLowerCase() === nAtom.symbol.trim().toLowerCase();
        if (!sameKey && !sameSymbol) continue;

        const sim = jaccardSimilarity(
          localAtom.tokens.length > 0 ? localAtom.tokens : tokenizeText(localAtom.statement),
          nAtom.tokens.length > 0 ? nAtom.tokens : tokenizeText(nAtom.statement)
        );
        const polarityConflict = detectPolarityConflict(localAtom.statement, nAtom.statement);
        if (sim < 0.45 || polarityConflict.conflict) {
          pushUnique({
            id: `col_${neighbor.issue_key}_contract_${localAtom.symbol}`,
            neighbor_key: neighbor.issue_key,
            hop,
            kind: 'CONTRACT_DIVERGENCE',
            severity: 'HIGH',
            symbol: localAtom.symbol,
            scope: `${localAtom.scope} vs ${nAtom.scope}`,
            local_statement: localAtom.statement,
            neighbor_statement: nAtom.statement,
            summary: polarityConflict.conflict
              ? `Polarity contract conflict on "${localAtom.symbol}" between ${localState.issue_key} and ${hop}-hop sibling ${neighbor.issue_key} (${polarityConflict.reason}).`
              : `Contract conflict on "${localAtom.symbol}" between ${localState.issue_key} and ${hop}-hop sibling ${neighbor.issue_key} (similarity=${sim.toFixed(2)}).`
          });
        }
      }
    }

    // 3. Active unexpired lease on sibling touching overlapping files/scopes
    if (neighbor.lease && !isLeaseExpired(neighbor.lease, nowIso)) {
      const neighborFiles = new Set<string>([
        ...neighbor.checkpoints.flatMap((c) => c.files_touched.map((f) => f.trim().toLowerCase())),
        ...neighbor.atoms.filter((a) => a.status === 'ACTIVE').map((a) => a.scope.trim().toLowerCase())
      ]);
      const overlapping = Array.from(localFiles).filter((f) => f && f !== 'issue' && neighborFiles.has(f));
      if (overlapping.length > 0) {
        pushUnique({
          id: `col_${neighbor.issue_key}_lease_overlap`,
          neighbor_key: neighbor.issue_key,
          hop,
          kind: 'ACTIVE_LEASE_OVERLAP',
          severity: 'MEDIUM',
          scope: overlapping.slice(0, 3).join(', '),
          summary: `${neighbor.lease.holder.client}/${neighbor.lease.holder.model} holds active lease on ${neighbor.issue_key} touching shared file(s): ${overlapping.slice(0, 3).join(', ')}.`
        });
      }
    }
  }

  return collisions;
}
