import { maskLeaseToken } from './lease';
import { redactDeep } from './redactor';
import { estimateTokens, retrieveWithBm25Rrf, type RankedAtom } from './retrieval';
import { canUseToon, encodeToonTable, type ToonRow } from './toon';
import { formatClock } from './vector-clock';
import type {
  ArchivalPointer,
  CompiledLens,
  GraphNeighbor,
  IssueMemoryState,
  LensFormat,
  MemoryAtom,
  NeighborCollision,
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
  filesTouched?: string[];
  focusSymbols?: string[];
  page?: number;
  pageSize?: number;
  neighborAtoms?: MemoryAtom[];
  collisions?: NeighborCollision[];
}

interface LensBodyPayload {
  core_summary: string;
  sections: Record<string, unknown>;
  toon_blocks?: Record<string, string>;
}

const SECTION_TOON_KEYS: Record<string, string> = {
  acceptance_criteria: 'acceptance_criteria',
  do_not_retry_guardrails: 'do_not_retry',
  active_contracts: 'contracts',
  working_decisions: 'decisions',
  graph_neighbors: 'neighbors',
  sibling_collisions: 'collisions',
  passport_lineage: 'passport_lineage',
  ac_matrix: 'ac_matrix',
  drift_flags: 'drift_flags'
};

function renderLensBody(
  coreSummary: string,
  draftSections: Record<string, unknown>,
  format: LensFormat
): { payload: LensBodyPayload; tokens: number; jsonRowTokens: number; toonRowTokens: number } {
  const toonBlocks: Record<string, string> = {};
  const renderedSections: Record<string, unknown> = {};
  let jsonRowTokens = 0;
  let toonRowTokens = 0;

  for (const [secKey, val] of Object.entries(draftSections)) {
    const toonKey = SECTION_TOON_KEYS[secKey];
    if (format === 'toon' && toonKey && Array.isArray(val) && canUseToon(val)) {
      const encoded = encodeToonTable(toonKey, val);
      if (encoded) {
        toonBlocks[toonKey] = encoded;
        jsonRowTokens += estimateTokens(JSON.stringify(val));
        toonRowTokens += estimateTokens(encoded);
        renderedSections[secKey] = { encoding: 'toon', rows: val.length, ref: toonKey };
        continue;
      }
    }
    renderedSections[secKey] = val;
  }

  const payload: LensBodyPayload = {
    core_summary: coreSummary,
    sections: renderedSections,
    ...(Object.keys(toonBlocks).length > 0 ? { toon_blocks: toonBlocks } : {})
  };
  return {
    payload,
    tokens: estimateTokens(JSON.stringify(payload)),
    jsonRowTokens,
    toonRowTokens
  };
}

function fitSummaryToBudget(summary: string, budget: number): string {
  const minWrapperTokens = estimateTokens(JSON.stringify({ core_summary: '', sections: {} }));
  if (budget <= minWrapperTokens) return '';
  if (estimateTokens(JSON.stringify({ core_summary: summary, sections: {} })) <= budget) {
    return summary;
  }
  let lo = 0;
  let hi = summary.length;
  let best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = mid === summary.length ? summary : mid <= 3 ? summary.slice(0, mid) : `${summary.slice(0, mid - 3)}...`;
    if (estimateTokens(JSON.stringify({ core_summary: candidate, sections: {} })) <= budget) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function compileRoleLens(
  state: IssueMemoryState,
  options: CompileLensOptions
): CompiledLens {
  const role: RoleLens = options.role;
  const format: LensFormat = options.format === 'toon' ? 'toon' : 'json';
  const rawBudget = options.tokenBudget ?? ROLE_TOKEN_BUDGETS[role];
  const budget = Math.max(1, Math.min(8000, Math.floor(Number.isFinite(rawBudget) ? rawBudget : ROLE_TOKEN_BUDGETS[role])));

  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, Math.min(25, options.pageSize ?? 6));

  const combinedAtoms: MemoryAtom[] = [
    ...state.atoms,
    ...(options.neighborAtoms ?? [])
  ];

  const inferredFilesTouched =
    options.filesTouched && options.filesTouched.length > 0
      ? options.filesTouched
      : state.checkpoints.slice(-2).flatMap((cp) => cp.files_touched ?? []);

  const queryLower = (options.query ?? '').toLowerCase();
  const inferredSymbols =
    options.focusSymbols && options.focusSymbols.length > 0
      ? options.focusSymbols
      : Array.from(
          new Set(
            combinedAtoms
              .map((a) => a.symbol)
              .filter((sym) => sym && queryLower.includes(sym.toLowerCase()))
          )
        );

  const defaultQuery =
    options.query?.trim() ||
    `${state.issue_key} ${state.issue_summary} ${state.acceptance_criteria.map((a) => a.text).join(' ')}`;

  // Rank and classify ALL live atoms into Priority Tiers 1..4
  const fullRetrieval = retrieveWithBm25Rrf(combinedAtoms, {
    query: defaultQuery,
    tokenBudget: Number.MAX_SAFE_INTEGER,
    filesTouched: inferredFilesTouched,
    focusSymbols: inferredSymbols,
    page: 1,
    pageSize: 25
  });

  const rankedAll = fullRetrieval.selected;

  const toDeadEndRow = (r: RankedAtom): ToonRow => ({
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    reason: r.atom.failure_reason ?? r.atom.statement,
    client: r.atom.passport?.client ?? 'unknown',
    failures: r.atom.failure_count ?? 1
  });

  const toContractRow = (r: RankedAtom): ToonRow => ({
    id: r.atom.id,
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    statement: r.atom.statement,
    hop: r.hop_distance
  });

  const toDecisionRow = (r: RankedAtom): ToonRow => ({
    kind: r.atom.kind,
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    statement: r.atom.statement,
    rrf: r.rrf_score
  });

  const tier1Ranked = rankedAll.filter((r) => r.priority_tier === 1);
  const tier2ContractRanked = rankedAll.filter(
    (r) => r.priority_tier === 2 && r.atom.kind === 'CONTRACT'
  );
  const tier2DecisionRanked = rankedAll.filter(
    (r) => r.priority_tier === 2 && r.atom.kind !== 'CONTRACT'
  );
  const tier3ContractRanked = rankedAll.filter(
    (r) => r.priority_tier === 3 && r.atom.kind === 'CONTRACT'
  );
  const tier3DecisionRanked = rankedAll.filter(
    (r) => r.priority_tier === 3 && r.atom.kind !== 'CONTRACT'
  );
  const tier4Ranked = rankedAll.filter((r) => r.priority_tier === 4);

  const lastCheckpoint = state.checkpoints[state.checkpoints.length - 1] ?? null;
  const receipt = state.last_receipt;

  let fullSummary = '';
  if (role === 'implementer') {
    fullSummary = `[${state.issue_key}] ${state.issue_summary} | Clock ${formatClock(state.clock)} | Dead-ends=${tier1Ranked.length} | ACs=${state.acceptance_criteria.length}`;
  } else if (role === 'model_handoff') {
    fullSummary = `HANDOFF ${state.issue_key} | Clock ${formatClock(state.clock)} | Last checkpoint=${lastCheckpoint?.checkpoint_id ?? 'none'} | Guardrails=${tier1Ranked.length}`;
  } else if (role === 'human_reviewer') {
    fullSummary = `REVIEW ${state.issue_key} | Verdict=${receipt?.verdict ?? 'UNAUDITED'} | Coverage=${receipt?.coverage_score ?? 0}% | Reopens=${state.reopen_autopsies.length}`;
  } else {
    fullSummary = `PM-DRIFT ${state.issue_key} | Status=${state.issue_status} | Clock ${formatClock(state.clock)} | DriftFlags=${state.drift_flags.length} | Reopens=${state.reopen_autopsies.length}`;
  }

  // Redact all candidate blocks once before deterministic tier-budget packing
  const sanitizedCandidates = redactDeep({
    fullSummary,
    compactSummary: `[${state.issue_key}] ${formatClock(state.clock)}`,
    tier1: tier1Ranked.map((r) => ({ id: r.atom.id, row: toDeadEndRow(r) })),
    tier2Contracts: tier2ContractRanked.map((r) => ({ id: r.atom.id, row: toContractRow(r) })),
    tier2Decisions: tier2DecisionRanked.map((r) => ({ id: r.atom.id, row: toDecisionRow(r) })),
    tier3Contracts: tier3ContractRanked.map((r) => ({ id: r.atom.id, row: toContractRow(r) })),
    tier3Decisions: tier3DecisionRanked.map((r) => ({ id: r.atom.id, row: toDecisionRow(r) })),
    tier4Decisions: tier4Ranked.map((r) => ({ id: r.atom.id, row: toDecisionRow(r) })),
    acRows: state.acceptance_criteria.map((ac) => ({
      id: ac.id,
      required: ac.required,
      text: ac.text
    })) as ToonRow[],
    neighborRows: state.neighbors.slice(0, 12).map((n: GraphNeighbor) => ({
      key: n.key,
      type: n.type,
      relation: n.relation,
      hop: n.hop,
      title: n.title
    })) as ToonRow[],
    collisionRows: (options.collisions ?? []).map((c) => ({
      neighbor: c.neighbor_key,
      kind: c.kind,
      severity: c.severity,
      summary: c.summary
    })) as ToonRow[],
    lastCheckpoint: lastCheckpoint
      ? {
          checkpoint_id: lastCheckpoint.checkpoint_id,
          summary: lastCheckpoint.summary,
          files_touched: lastCheckpoint.files_touched,
          next_step: lastCheckpoint.next_step,
          passport: lastCheckpoint.passport
        }
      : null,
    compactCheckpoint: lastCheckpoint
      ? {
          checkpoint_id: lastCheckpoint.checkpoint_id,
          next_step: lastCheckpoint.next_step.slice(0, 140),
          files_touched: lastCheckpoint.files_touched.slice(0, 5),
          summary: lastCheckpoint.summary.slice(0, 140)
        }
      : null,
    passportHistory: state.checkpoints.slice(-8).map((cp) => ({
      checkpoint_id: cp.checkpoint_id,
      client: cp.passport.client,
      model: cp.passport.model,
      session_id: cp.passport.session_id,
      next_step: cp.next_step,
      clock_a: cp.clock.A
    })) as ToonRow[],
    receiptSummary: receipt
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
    acMatrixRows: (receipt?.ac_matrix ?? []).map((row) => ({
      ac_id: row.ac_id,
      status: row.status,
      confidence: row.confidence,
      evidence: row.evidence_refs.join('; ') || 'NONE'
    })) as ToonRow[],
    reopenAutopsies: state.reopen_autopsies.slice(-2),
    driftRows: state.drift_flags
      .slice(-10)
      .reverse()
      .map((d) => ({
        id: d.id,
        severity: d.severity,
        reason: d.reason,
        client: d.flagged_by.client,
        clock_j: d.clock.J,
        clock_c: d.clock.C
      })) as ToonRow[],
    confluenceRefs: state.confluence_adr_refs.map((c) => ({
      page_id: c.page_id,
      title: c.title ?? 'Confluence Spec',
      version: c.version,
      updated_at: c.updated_at
    }))
  }).value;

  let activeSummary = sanitizedCandidates.fullSummary;
  const sections: Record<string, unknown> = {};
  const packedAtomIds = new Set<string>();

  // Guarantee maximum Tier-1 DO_NOT_RETRY preservation: if compacting core_summary fits more Tier-1 entries
  // within budget, prefer the richer summary that maximizes packed Tier-1 count.
  if (sanitizedCandidates.tier1.length > 0) {
    const countPackableTier1 = (summaryCandidate: string): number => {
      let packedRows: ToonRow[] = [];
      let count = 0;
      for (const item of sanitizedCandidates.tier1) {
        const trial = [...packedRows, item.row];
        if (renderLensBody(summaryCandidate, { do_not_retry_guardrails: trial }, format).tokens <= budget) {
          packedRows = trial;
          count += 1;
        }
      }
      return count;
    };

    const summaryCandidates = [
      sanitizedCandidates.fullSummary,
      sanitizedCandidates.compactSummary,
      `[${state.issue_key}]`
    ];
    let bestSummary = activeSummary;
    let bestCount = countPackableTier1(bestSummary);

    for (const candidate of summaryCandidates.slice(1)) {
      const cCount = countPackableTier1(candidate);
      if (cCount > bestCount) {
        bestCount = cCount;
        bestSummary = candidate;
      }
    }
    activeSummary = bestSummary;
  }

  if (renderLensBody(activeSummary, sections, format).tokens > budget) {
    activeSummary = fitSummaryToBudget(activeSummary, budget);
  }

  const trySetSection = (key: string, value: unknown): boolean => {
    const trial = { ...sections, [key]: value };
    if (renderLensBody(activeSummary, trial, format).tokens <= budget) {
      sections[key] = value;
      return true;
    }
    return false;
  };

  const tryAppendRow = (sectionKey: string, row: ToonRow, atomId?: string): boolean => {
    const cur = Array.isArray(sections[sectionKey]) ? (sections[sectionKey] as ToonRow[]) : [];
    const next = [...cur, row];
    const trial = { ...sections, [sectionKey]: next };
    if (renderLensBody(activeSummary, trial, format).tokens <= budget) {
      sections[sectionKey] = next;
      if (atomId) packedAtomIds.add(atomId);
      return true;
    }
    return false;
  };

  // ===========================================================================
  // TIER 1: Active DO_NOT_RETRY negative knowledge (never dropped unless budget cannot fit 1 entry)
  // ===========================================================================
  for (const item of sanitizedCandidates.tier1) {
    tryAppendRow('do_not_retry_guardrails', item.row, item.id);
  }

  // ===========================================================================
  // TIER 2: Active constraints/decisions matching current filesTouched / symbols + active collisions/audits
  // ===========================================================================
  for (const col of sanitizedCandidates.collisionRows) {
    tryAppendRow('sibling_collisions', col);
  }

  if (role === 'human_reviewer') {
    if (sanitizedCandidates.receiptSummary !== null) {
      trySetSection('confidence_receipt', sanitizedCandidates.receiptSummary);
    } else {
      trySetSection('confidence_receipt', null);
    }
  } else if (role === 'pm_drift') {
    for (const d of sanitizedCandidates.driftRows) {
      tryAppendRow('drift_flags', d);
    }
    trySetSection('last_verdict', receipt?.verdict ?? 'UNAUDITED');
    trySetSection('reopen_count', state.reopen_autopsies.length);
  }

  for (const item of sanitizedCandidates.tier2Contracts) {
    tryAppendRow('active_contracts', item.row, item.id);
  }
  for (const item of sanitizedCandidates.tier2Decisions) {
    tryAppendRow('working_decisions', item.row, item.id);
  }

  // ===========================================================================
  // TIER 3: Latest open loops & active decisions / contracts / ACs
  // ===========================================================================
  if (role === 'model_handoff') {
    if (sanitizedCandidates.lastCheckpoint) {
      if (!trySetSection('last_checkpoint', sanitizedCandidates.lastCheckpoint)) {
        trySetSection('last_checkpoint', sanitizedCandidates.compactCheckpoint);
      }
    } else {
      trySetSection('last_checkpoint', null);
    }
  } else if (role === 'implementer' && sanitizedCandidates.lastCheckpoint) {
    if (!trySetSection('latest_open_loop', sanitizedCandidates.compactCheckpoint)) {
      trySetSection('latest_open_loop', {
        checkpoint_id: sanitizedCandidates.compactCheckpoint?.checkpoint_id,
        next_step: sanitizedCandidates.compactCheckpoint?.next_step
      });
    }
  }

  if (role === 'human_reviewer') {
    for (const row of sanitizedCandidates.acMatrixRows) {
      tryAppendRow('ac_matrix', row);
    }
  }

  for (const item of sanitizedCandidates.tier3Contracts) {
    tryAppendRow('active_contracts', item.row, item.id);
  }
  for (const item of sanitizedCandidates.tier3Decisions) {
    tryAppendRow('working_decisions', item.row, item.id);
  }

  if (role === 'implementer' || role === 'model_handoff') {
    for (const ac of sanitizedCandidates.acRows) {
      tryAppendRow('acceptance_criteria', ac);
    }
  }

  // ===========================================================================
  // TIER 4: Remaining ranked archival history trimmed cleanly to tokenBudget
  // ===========================================================================
  for (const item of sanitizedCandidates.tier4Decisions) {
    tryAppendRow('working_decisions', item.row, item.id);
  }

  if (role === 'model_handoff') {
    for (const ph of sanitizedCandidates.passportHistory) {
      tryAppendRow('passport_lineage', ph);
    }
  }

  if (role === 'implementer' || role === 'pm_drift') {
    for (const nb of sanitizedCandidates.neighborRows) {
      tryAppendRow('graph_neighbors', nb);
    }
  }

  if (role === 'human_reviewer') {
    for (const aut of sanitizedCandidates.reopenAutopsies) {
      const cur = Array.isArray(sections.reopen_autopsies) ? (sections.reopen_autopsies as unknown[]) : [];
      trySetSection('reopen_autopsies', [...cur, aut]);
    }
  }

  if (role === 'pm_drift') {
    for (const cref of sanitizedCandidates.confluenceRefs) {
      const cur = Array.isArray(sections.confluence_adr_refs) ? (sections.confluence_adr_refs as unknown[]) : [];
      trySetSection('confluence_adr_refs', [...cur, cref]);
    }
  }

  // Attach empty structural arrays only when room remains in budget
  const baselineKeys: string[] =
    role === 'implementer'
      ? ['acceptance_criteria', 'do_not_retry_guardrails', 'active_contracts', 'working_decisions', 'graph_neighbors']
      : role === 'model_handoff'
        ? ['passport_lineage', 'do_not_retry_guardrails', 'active_contracts', 'working_decisions', 'acceptance_criteria']
        : role === 'human_reviewer'
          ? ['ac_matrix', 'do_not_retry_guardrails', 'reopen_autopsies']
          : ['drift_flags', 'confluence_adr_refs', 'graph_neighbors'];

  for (const k of baselineKeys) {
    if (!(k in sections)) {
      trySetSection(k, []);
    }
  }

  const finalRendered = renderLensBody(activeSummary, sections, format);
  const estimatedTokens = finalRendered.tokens;

  // Paginate all live atoms not included in the packed lens
  const overflowRanked = rankedAll.filter((r) => !packedAtomIds.has(r.atom.id));
  const pageStart = (page - 1) * pageSize;
  const archivalPointers: ArchivalPointer[] = overflowRanked
    .slice(pageStart, pageStart + pageSize)
    .map((r) => ({
      id: r.atom.id,
      kind: r.atom.kind,
      symbol: r.atom.symbol,
      scope: r.atom.scope,
      estimated_tokens: r.estimated_tokens,
      page
    }));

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
    finalRendered.jsonRowTokens > 0
      ? Math.max(0, Math.round((1 - finalRendered.toonRowTokens / finalRendered.jsonRowTokens) * 100))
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
    lease: maskLeaseToken(state.lease),
    core_summary: finalRendered.payload.core_summary,
    sections: finalRendered.payload.sections,
    ...(finalRendered.payload.toon_blocks ? { toon_blocks: finalRendered.payload.toon_blocks } : {}),
    archival_pointers: archivalPointers,
    pagination: {
      page,
      page_size: pageSize,
      total_archival: overflowRanked.length,
      has_more: pageStart + pageSize < overflowRanked.length
    }
  };
}
