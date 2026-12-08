import { redactDeep } from './redactor';
import { estimateTokens, retrieveWithBm25Rrf } from './retrieval';
import { canUseToon, encodeToonTable, type ToonRow } from './toon';
import { formatClock } from './vector-clock';
import type {
  CompiledLens,
  GraphNeighbor,
  IssueMemoryState,
  LensFormat,
  MemoryAtom,
  RoleLens
} from './types';

export const ROLE_TOKEN_BUDGETS: Record<RoleLens, number> = {
  implementer: 1800,
  model_handoff: 2200,
  human_reviewer: 1400,
  pm_drift: 1000
};

export interface CompileLensOptions {
  role: RoleLens;
  format?: LensFormat;
  query?: string;
  tokenBudget?: number;
  page?: number;
  pageSize?: number;
  neighborAtoms?: MemoryAtom[];
  collisions?: import('./types').NeighborCollision[];
}

function maybeAttachToon(
  toonBlocks: Record<string, string>,
  toonJsonRowTokens: { json: number; toon: number },
  key: string,
  rows: ToonRow[],
  requestedFormat: LensFormat
): unknown {
  if (requestedFormat === 'toon' && canUseToon(rows)) {
    const encoded = encodeToonTable(key, rows);
    if (encoded) {
      toonBlocks[key] = encoded;
      toonJsonRowTokens.json += estimateTokens(JSON.stringify(rows));
      toonJsonRowTokens.toon += estimateTokens(encoded);
      return { encoding: 'toon', rows: rows.length, ref: key };
    }
  }
  return rows;
}

export function compileRoleLens(
  state: IssueMemoryState,
  options: CompileLensOptions
): CompiledLens {
  const role: RoleLens = options.role;
  const format: LensFormat = options.format === 'toon' ? 'toon' : 'json';
  const budget = Math.max(300, Math.min(4000, options.tokenBudget ?? ROLE_TOKEN_BUDGETS[role]));

  const combinedAtoms: MemoryAtom[] = [
    ...state.atoms,
    ...(options.neighborAtoms ?? [])
  ];

  const defaultQuery =
    options.query?.trim() ||
    `${state.issue_key} ${state.issue_summary} ${state.acceptance_criteria.map((a) => a.text).join(' ')}`;

  const retrieval = retrieveWithBm25Rrf(combinedAtoms, {
    query: defaultQuery,
    tokenBudget: Math.floor(budget * 0.7),
    page: options.page ?? 1,
    pageSize: options.pageSize ?? 6
  });

  const toonBlocks: Record<string, string> = {};
  const toonTokenTracker = { json: 0, toon: 0 };
  const deadEndAtoms = combinedAtoms.filter((a) => a.status === 'DO_NOT_RETRY');
  const contractAtoms = retrieval.selected.filter((r) => r.atom.kind === 'CONTRACT');
  const decisionAtoms = retrieval.selected.filter(
    (r) => r.atom.kind === 'DECISION' || r.atom.kind === 'CONTEXT_FACT'
  );

  const deadEndRows: ToonRow[] = deadEndAtoms.slice(0, 12).map((a) => ({
    symbol: a.symbol,
    scope: a.scope,
    reason: a.failure_reason ?? a.statement,
    client: a.passport.client,
    failures: a.failure_count ?? 1
  }));

  const contractRows: ToonRow[] = contractAtoms.map((r) => ({
    id: r.atom.id,
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    statement: r.atom.statement,
    hop: r.hop_distance
  }));

  const decisionRows: ToonRow[] = decisionAtoms.map((r) => ({
    kind: r.atom.kind,
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    statement: r.atom.statement,
    rrf: r.rrf_score
  }));

  const neighborRows: ToonRow[] = state.neighbors.slice(0, 12).map((n: GraphNeighbor) => ({
    key: n.key,
    type: n.type,
    relation: n.relation,
    hop: n.hop,
    title: n.title
  }));

  const acRows: ToonRow[] = state.acceptance_criteria.map((ac) => ({
    id: ac.id,
    required: ac.required,
    text: ac.text
  }));

  const collisionRows: ToonRow[] = (options.collisions ?? []).map((c) => ({
    neighbor: c.neighbor_key,
    kind: c.kind,
    severity: c.severity,
    summary: c.summary
  }));

  let coreSummary = '';
  let sections: Record<string, unknown> = {};

  if (role === 'implementer') {
    coreSummary = `[${state.issue_key}] ${state.issue_summary} | Clock ${formatClock(state.clock)} | Dead-ends=${deadEndAtoms.length} | ACs=${state.acceptance_criteria.length}`;
    sections = {
      acceptance_criteria: maybeAttachToon(toonBlocks, toonTokenTracker, 'acceptance_criteria', acRows, format),
      do_not_retry_guardrails: maybeAttachToon(toonBlocks, toonTokenTracker, 'do_not_retry', deadEndRows, format),
      active_contracts: maybeAttachToon(toonBlocks, toonTokenTracker, 'contracts', contractRows, format),
      working_decisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'decisions', decisionRows, format),
      graph_neighbors: maybeAttachToon(toonBlocks, toonTokenTracker, 'neighbors', neighborRows, format),
      ...(collisionRows.length > 0
        ? { sibling_collisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'collisions', collisionRows, format) }
        : {})
    };
  } else if (role === 'model_handoff') {
    const lastCheckpoint = state.checkpoints[state.checkpoints.length - 1] ?? null;
    const passportHistory = state.checkpoints.slice(-8).map((cp) => ({
      checkpoint_id: cp.checkpoint_id,
      client: cp.passport.client,
      model: cp.passport.model,
      session_id: cp.passport.session_id,
      next_step: cp.next_step,
      clock_a: cp.clock.A
    }));
    coreSummary = `HANDOFF ${state.issue_key} | Clock ${formatClock(state.clock)} | Last checkpoint=${lastCheckpoint?.checkpoint_id ?? 'none'} | Guardrails=${deadEndAtoms.length}`;
    sections = {
      last_checkpoint: lastCheckpoint
        ? {
            checkpoint_id: lastCheckpoint.checkpoint_id,
            summary: lastCheckpoint.summary,
            files_touched: lastCheckpoint.files_touched,
            next_step: lastCheckpoint.next_step,
            passport: lastCheckpoint.passport
          }
        : null,
      passport_lineage: maybeAttachToon(toonBlocks, toonTokenTracker, 'passport_lineage', passportHistory, format),
      do_not_retry_guardrails: maybeAttachToon(toonBlocks, toonTokenTracker, 'do_not_retry', deadEndRows, format),
      active_contracts: maybeAttachToon(toonBlocks, toonTokenTracker, 'contracts', contractRows, format),
      working_decisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'decisions', decisionRows, format),
      acceptance_criteria: maybeAttachToon(toonBlocks, toonTokenTracker, 'acceptance_criteria', acRows, format),
      ...(collisionRows.length > 0
        ? { sibling_collisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'collisions', collisionRows, format) }
        : {})
    };
  } else if (role === 'human_reviewer') {
    const receipt = state.last_receipt;
    coreSummary = `REVIEW ${state.issue_key} | Verdict=${receipt?.verdict ?? 'UNAUDITED'} | Coverage=${receipt?.coverage_score ?? 0}% | Reopens=${state.reopen_autopsies.length}`;
    const acMatrixRows: ToonRow[] = (receipt?.ac_matrix ?? []).map((row) => ({
      ac_id: row.ac_id,
      status: row.status,
      confidence: row.confidence,
      evidence: row.evidence_refs.join('; ') || 'NONE'
    }));
    sections = {
      confidence_receipt: receipt
        ? {
            receipt_id: receipt.receipt_id,
            verdict: receipt.verdict,
            coverage_score: receipt.coverage_score,
            stale_dimensions: receipt.stale_dimensions,
            missing_acs: receipt.missing_acs,
            failed_acs: receipt.failed_acs,
            summary: receipt.summary
          }
        : null,
      ac_matrix: maybeAttachToon(toonBlocks, toonTokenTracker, 'ac_matrix', acMatrixRows, format),
      do_not_retry_guardrails: maybeAttachToon(toonBlocks, toonTokenTracker, 'do_not_retry', deadEndRows, format),
      reopen_autopsies: state.reopen_autopsies.slice(-2),
      ...(collisionRows.length > 0
        ? { sibling_collisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'collisions', collisionRows, format) }
        : {})
    };
  } else {
    // pm_drift
    const driftRows: ToonRow[] = state.drift_flags.slice(-10).map((d) => ({
      id: d.id,
      severity: d.severity,
      reason: d.reason,
      client: d.flagged_by.client,
      clock_j: d.clock.J,
      clock_c: d.clock.C
    }));
    coreSummary = `PM-DRIFT ${state.issue_key} | Status=${state.issue_status} | Clock ${formatClock(state.clock)} | DriftFlags=${state.drift_flags.length} | Reopens=${state.reopen_autopsies.length}`;
    sections = {
      drift_flags: maybeAttachToon(toonBlocks, toonTokenTracker, 'drift_flags', driftRows, format),
      confluence_adr_refs: state.confluence_adr_refs.map((c) => ({
        page_id: c.page_id,
        title: c.title ?? 'Confluence Spec',
        version: c.version,
        updated_at: c.updated_at
      })),
      graph_neighbors: maybeAttachToon(toonBlocks, toonTokenTracker, 'neighbors', neighborRows, format),
      ...(collisionRows.length > 0
        ? { sibling_collisions: maybeAttachToon(toonBlocks, toonTokenTracker, 'collisions', collisionRows, format) }
        : {}),
      last_verdict: state.last_receipt?.verdict ?? 'UNAUDITED',
      reopen_count: state.reopen_autopsies.length
    };
  }

  const sanitized = redactDeep({
    core_summary: coreSummary,
    sections,
    toon_blocks: Object.keys(toonBlocks).length > 0 ? toonBlocks : undefined
  }).value;

  const totalSerialized = JSON.stringify(sanitized);
  const estimatedTokens = estimateTokens(totalSerialized);

  // Compute raw un-compiled working-memory token estimate (no BM25/RRF pruning, no TOON compression)
  const rawPayload = redactDeep({
    issue_key: state.issue_key,
    issue_summary: state.issue_summary,
    clock: state.clock,
    acceptance_criteria: state.acceptance_criteria,
    atoms: combinedAtoms,
    checkpoints: state.checkpoints,
    evidence: state.evidence,
    neighbors: state.neighbors,
    drift_flags: state.drift_flags,
    reopen_autopsies: state.reopen_autopsies,
    collisions: options.collisions ?? []
  }).value;
  const rawEstimatedTokens = Math.max(estimatedTokens, estimateTokens(JSON.stringify(rawPayload)));
  const savingsPct =
    rawEstimatedTokens > 0
      ? Math.max(0, Math.round((1 - estimatedTokens / rawEstimatedTokens) * 100))
      : 0;
  const toonSavingsPct =
    toonTokenTracker.json > 0
      ? Math.max(0, Math.round((1 - toonTokenTracker.toon / toonTokenTracker.json) * 100))
      : undefined;

  return {
    role,
    format,
    token_budget: budget,
    estimated_tokens: estimatedTokens,
    raw_estimated_tokens: rawEstimatedTokens,
    savings_pct: savingsPct,
    ...(toonSavingsPct !== undefined ? { toon_savings_pct: toonSavingsPct } : {}),
    clock: { ...state.clock },
    lease: state.lease,
    core_summary: sanitized.core_summary,
    sections: sanitized.sections,
    ...(sanitized.toon_blocks ? { toon_blocks: sanitized.toon_blocks } : {}),
    archival_pointers: retrieval.archival_pointers,
    pagination: {
      page: retrieval.page,
      page_size: retrieval.page_size,
      total_archival: retrieval.total_archival,
      has_more: retrieval.has_more
    }
  };
}
