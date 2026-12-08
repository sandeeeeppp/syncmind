import { redactString } from './redactor';
import type {
  AgentPassport,
  IncomingAtomInput,
  MemoryAtom,
  ReconciliationEvent,
  VectorClock
} from './types';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are',
  'was', 'were', 'be', 'been', 'by', 'at', 'from', 'as', 'that', 'this', 'it', 'not'
]);

export function normalizeSymbolScope(symbol: string, scope: string): string {
  const normSym = symbol.trim().toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9._:/-]/g, '');
  const normScope = scope.trim().toLowerCase().replace(/\\/g, '/').replace(/\s+/g, '_');
  return `${normSym || 'global'}::${normScope || 'issue'}`;
}

export function tokenizeText(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(cleaned));
}

export function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function deterministicAtomId(normalizedKey: string, clock: VectorClock, seq: number): string {
  return `atom_${normalizedKey.replace(/[^a-z0-9]/g, '_').slice(0, 32)}_${clock.J}_${clock.C}_${clock.A}_${seq}`;
}

export interface ReconcileBatchResult {
  atoms: MemoryAtom[];
  events: ReconciliationEvent[];
  redactionCount: number;
  redactedTypes: string[];
}

/**
 * Mem0-style deterministic reconciliation with bi-temporal tracking:
 * - Preserves NEGATIVE_KNOWLEDGE ("DO_NOT_RETRY") across agent switches (never deleted/silently overwritten).
 * - Uses normalized (symbol, scope) + token-Jaccard similarity to emit ADD | UPDATE | INVALIDATE | NOOP.
 */
export function reconcileMemoryBatch(
  existingAtoms: MemoryAtom[],
  incomingList: IncomingAtomInput[],
  passport: AgentPassport,
  clock: VectorClock,
  nowIso: string = new Date().toISOString(),
  sourceIssue?: string
): ReconcileBatchResult {
  const atoms = existingAtoms.map((a) => ({ ...a, tokens: [...a.tokens] }));
  const events: ReconciliationEvent[] = [];
  let totalRedactions = 0;
  const redactedTypes = new Set<string>();

  incomingList.forEach((rawInput, index) => {
    const redStmt = redactString(rawInput.statement);
    const redFail = rawInput.failure_reason ? redactString(rawInput.failure_reason) : undefined;
    totalRedactions += redStmt.redactionCount + (redFail?.redactionCount ?? 0);
    for (const t of redStmt.redactedTypes) redactedTypes.add(t);
    for (const t of redFail?.redactedTypes ?? []) redactedTypes.add(t);

    const normalizedKey = normalizeSymbolScope(rawInput.symbol, rawInput.scope);
    const statement = redStmt.value.trim();
    const tokens = tokenizeText(`${rawInput.symbol} ${rawInput.scope} ${statement} ${redFail?.value ?? ''}`);
    const validAt = rawInput.valid_at ?? nowIso;

    // Match active/do-not-retry atoms on the same normalized (symbol, scope)
    const candidates = atoms.filter(
      (a) =>
        a.normalized_key === normalizedKey &&
        (a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY')
    );

    // Special preservation invariant for NEGATIVE_KNOWLEDGE:
    // Failed attempts become permanent DO_NOT_RETRY guardrails across agent switches.
    if (rawInput.kind === 'NEGATIVE_KNOWLEDGE') {
      let bestMatch: MemoryAtom | null = null;
      let bestJaccard = 0;
      for (const c of candidates) {
        if (c.kind === 'NEGATIVE_KNOWLEDGE') {
          const sim = jaccardSimilarity(tokens, c.tokens);
          if (sim > bestJaccard) {
            bestJaccard = sim;
            bestMatch = c;
          }
        }
      }

      if (bestMatch && bestJaccard >= 0.72) {
        bestMatch.failure_count = (bestMatch.failure_count ?? 1) + 1;
        bestMatch.hit_count = (bestMatch.hit_count ?? 1) + 1;
        bestMatch.ingested_at = nowIso;
        bestMatch.passport = { ...passport };
        bestMatch.clock = { ...clock };
        events.push({
          op: 'UPDATE',
          atom_id: bestMatch.id,
          target_id: bestMatch.id,
          normalized_key: normalizedKey,
          jaccard: Number(bestJaccard.toFixed(3)),
          reason: `Preserved DO_NOT_RETRY guardrail across agent handoff (failures=${bestMatch.failure_count})`,
          timestamp: nowIso
        });
        return;
      }

      const newId = deterministicAtomId(normalizedKey, clock, index);
      const newAtom: MemoryAtom = {
        id: newId,
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: rawInput.symbol.trim(),
        scope: rawInput.scope.trim(),
        normalized_key: normalizedKey,
        statement,
        tokens,
        valid_at: validAt,
        invalid_at: null,
        ingested_at: nowIso,
        status: 'DO_NOT_RETRY',
        tier: 'CORE',
        passport: { ...passport },
        clock: { ...clock },
        attempt_signature: rawInput.attempt_signature,
        failure_reason: redFail?.value ?? statement,
        failure_count: 1,
        hit_count: 1,
        source_issue: sourceIssue,
        hop_distance: 0
      };
      atoms.push(newAtom);
      events.push({
        op: 'ADD',
        atom_id: newId,
        normalized_key: normalizedKey,
        jaccard: 0,
        reason: 'Recorded negative knowledge DO_NOT_RETRY guardrail',
        timestamp: nowIso
      });
      return;
    }

    // Standard deterministic reconciliation for CONTRACT / DECISION / CONTEXT_FACT / EVIDENCE
    const compatibleCandidates = candidates.filter((c) => c.kind === rawInput.kind);
    let bestMatch: MemoryAtom | null = null;
    let bestJaccard = 0;

    for (const c of compatibleCandidates) {
      const sim = jaccardSimilarity(tokens, c.tokens);
      if (sim >= bestJaccard) {
        bestJaccard = sim;
        bestMatch = c;
      }
    }

    // 1) Explicit invalidation requested
    if (rawInput.explicit_invalidate) {
      let invalidatedCount = 0;
      for (const c of compatibleCandidates) {
        c.status = 'INVALIDATED';
        c.invalid_at = nowIso;
        invalidatedCount += 1;
        events.push({
          op: 'INVALIDATE',
          atom_id: c.id,
          target_id: c.id,
          normalized_key: normalizedKey,
          jaccard: Number(jaccardSimilarity(tokens, c.tokens).toFixed(3)),
          reason: 'Explicit invalidation by agent/trigger',
          timestamp: nowIso
        });
      }
      if (statement.length > 0 && invalidatedCount === 0) {
        events.push({
          op: 'NOOP',
          atom_id: 'none',
          normalized_key: normalizedKey,
          jaccard: 0,
          reason: 'No active atom matched explicit invalidation',
          timestamp: nowIso
        });
      }
      return;
    }

    // 2) High lexical overlap -> NOOP (duplicate suppressed)
    if (bestMatch && bestJaccard >= 0.88) {
      bestMatch.hit_count = (bestMatch.hit_count ?? 1) + 1;
      bestMatch.ingested_at = nowIso;
      events.push({
        op: 'NOOP',
        atom_id: bestMatch.id,
        target_id: bestMatch.id,
        normalized_key: normalizedKey,
        jaccard: Number(bestJaccard.toFixed(3)),
        reason: 'Duplicate knowledge suppressed (Jaccard >= 0.88)',
        timestamp: nowIso
      });
      return;
    }

    // 3) Moderate overlap -> UPDATE (bi-temporally supersede old atom, add refined atom)
    if (bestMatch && bestJaccard >= 0.45) {
      bestMatch.status = 'SUPERSEDED';
      bestMatch.invalid_at = nowIso;
      const newId = deterministicAtomId(normalizedKey, clock, index);
      atoms.push({
        id: newId,
        kind: rawInput.kind,
        symbol: rawInput.symbol.trim(),
        scope: rawInput.scope.trim(),
        normalized_key: normalizedKey,
        statement,
        tokens,
        valid_at: validAt,
        invalid_at: null,
        ingested_at: nowIso,
        status: 'ACTIVE',
        tier: rawInput.tier ?? bestMatch.tier ?? 'CORE',
        passport: { ...passport },
        clock: { ...clock },
        supersedes_id: bestMatch.id,
        hit_count: 1,
        source_issue: sourceIssue,
        hop_distance: 0
      });
      events.push({
        op: 'UPDATE',
        atom_id: newId,
        target_id: bestMatch.id,
        normalized_key: normalizedKey,
        jaccard: Number(bestJaccard.toFixed(3)),
        reason: 'Refined existing symbol/scope atom with bi-temporal supersession',
        timestamp: nowIso
      });
      return;
    }

    // 4) Same (symbol, scope) + same kind but contradictory/divergent (< 0.45) -> INVALIDATE old & ADD new
    if (bestMatch) {
      bestMatch.status = 'INVALIDATED';
      bestMatch.invalid_at = nowIso;
      events.push({
        op: 'INVALIDATE',
        atom_id: bestMatch.id,
        target_id: bestMatch.id,
        normalized_key: normalizedKey,
        jaccard: Number(bestJaccard.toFixed(3)),
        reason: 'Divergent replacement on same (symbol, scope)',
        timestamp: nowIso
      });
    }

    const newId = deterministicAtomId(normalizedKey, clock, index);
    atoms.push({
      id: newId,
      kind: rawInput.kind,
      symbol: rawInput.symbol.trim(),
      scope: rawInput.scope.trim(),
      normalized_key: normalizedKey,
      statement,
      tokens,
      valid_at: validAt,
      invalid_at: null,
      ingested_at: nowIso,
      status: 'ACTIVE',
      tier: rawInput.tier ?? (rawInput.kind === 'CONTRACT' ? 'CORE' : 'ARCHIVAL'),
      passport: { ...passport },
      clock: { ...clock },
      supersedes_id: bestMatch?.id,
      hit_count: 1,
      source_issue: sourceIssue,
      hop_distance: 0
    });
    events.push({
      op: 'ADD',
      atom_id: newId,
      target_id: bestMatch?.id,
      normalized_key: normalizedKey,
      jaccard: Number(bestJaccard.toFixed(3)),
      reason: bestMatch ? 'Added replacement atom after invalidation' : 'Added new memory atom',
      timestamp: nowIso
    });
  });

  return {
    atoms,
    events,
    redactionCount: totalRedactions,
    redactedTypes: Array.from(redactedTypes)
  };
}

/**
 * Bi-temporal point-in-time query: returns atoms valid at `validAtIso`
 * (and optionally already ingested by `ingestedAtIso`).
 */
export function queryMemoryAt(
  atoms: MemoryAtom[],
  validAtIso: string,
  ingestedAtIso?: string
): MemoryAtom[] {
  const validTs = Date.parse(validAtIso);
  const ingestedTs = ingestedAtIso ? Date.parse(ingestedAtIso) : Number.POSITIVE_INFINITY;

  return atoms.filter((atom) => {
    const atomValidStart = Date.parse(atom.valid_at);
    const atomValidEnd = atom.invalid_at ? Date.parse(atom.invalid_at) : Number.POSITIVE_INFINITY;
    const atomIngested = Date.parse(atom.ingested_at);

    return (
      atomValidStart <= validTs &&
      validTs < atomValidEnd &&
      atomIngested <= ingestedTs
    );
  });
}
