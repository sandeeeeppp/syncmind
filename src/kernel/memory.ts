import { redactString } from './redactor';
import type {
  AgentPassport,
  AtomKind,
  IncomingAtomInput,
  MemoryAtom,
  ReconciliationEvent,
  VectorClock
} from './types';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are',
  'was', 'were', 'be', 'been', 'by', 'at', 'from', 'as', 'that', 'this', 'it'
]);

const VALID_KINDS = new Set<AtomKind>([
  'CONTRACT',
  'DECISION',
  'NEGATIVE_KNOWLEDGE',
  'CONTEXT_FACT',
  'EVIDENCE'
]);

const NEGATION_WORDS = new Set([
  'not', 'no', 'never', 'neither', 'nor', 'none', 'without',
  'avoid', 'forbid', 'forbidden', 'prohibit', 'prohibited', 'ban', 'banned',
  'disallow', 'disallowed', 'disable', 'disabled', 'prevent', 'prevented',
  'skip', 'skipped', 'omit', 'omitted', 'bypass', 'bypassed',
  'reject', 'rejected', 'deny', 'denied', 'block', 'blocked',
  'stop', 'exclude', 'excluded', 'refuse', 'refused',
  'unencrypted', 'plaintext', 'false'
]);

const POLARITY_AUXILIARY_WORDS = new Set([
  ...STOP_WORDS,
  ...NEGATION_WORDS,
  'do', 'does', 'did', 'must', 'should', 'can', 'could', 'will', 'would',
  'may', 'might', 'shall', 'always', 'only', 'please', 'use', 'using', 'used',
  'keep', 'retain', 'preserve', 'remove', 'drop', 'make', 'ensure', 'set',
  'enable', 'enabled', 'allow', 'allowed', 'permit', 'permitted',
  'require', 'required', 'optional', 'include', 'included', 'encrypt', 'encrypted', 'true'
]);

const ANTONYM_PAIRS: Array<{ concept: string; pos: string[]; neg: string[]; symmetric?: boolean }> = [
  { concept: '_act:enable', pos: ['enable', 'enabled'], neg: ['disable', 'disabled'] },
  {
    concept: '_act:permit',
    pos: ['allow', 'allowed', 'permit', 'permitted'],
    neg: ['deny', 'denied', 'disallow', 'disallowed', 'forbid', 'forbidden', 'prohibit', 'prohibited', 'block', 'blocked', 'reject', 'rejected', 'ban', 'banned']
  },
  {
    concept: '_act:require',
    pos: ['require', 'required', 'always'],
    neg: ['optional', 'skip', 'skipped', 'omit', 'omitted', 'bypass', 'bypassed', 'never']
  },
  { concept: '_act:encrypt', pos: ['encrypt', 'encrypted'], neg: ['unencrypted', 'plaintext'] },
  { concept: '_act:include', pos: ['include', 'included'], neg: ['exclude', 'excluded', 'omit', 'omitted'] },
  { concept: '_act:use', pos: ['use', 'using', 'used', 'keep', 'retain', 'preserve'], neg: ['avoid', 'ban', 'banned', 'remove', 'drop', 'stop'] },
  { concept: '_act:bool', pos: ['true'], neg: ['false'] },
  { concept: '_act:sync', pos: ['sync', 'synchronous'], neg: ['async', 'asynchronous'], symmetric: true },
  { concept: '_act:state', pos: ['stateful'], neg: ['stateless'], symmetric: true },
  { concept: '_act:mut', pos: ['mutable'], neg: ['immutable'], symmetric: true }
];

const ANTONYM_LOOKUP = new Map<string, { concept: string; side: 0 | 1; symmetric: boolean }>();
for (const pair of ANTONYM_PAIRS) {
  for (const w of pair.pos) ANTONYM_LOOKUP.set(w, { concept: pair.concept, side: 0, symmetric: Boolean(pair.symmetric) });
  for (const w of pair.neg) ANTONYM_LOOKUP.set(w, { concept: pair.concept, side: 1, symmetric: Boolean(pair.symmetric) });
}

function normalizeContractions(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bcan't\b|\bcannot\b/g, 'can not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bshan't\b/g, 'shall not')
    .replace(/\bain't\b/g, 'is not')
    .replace(/\b([a-z]+)n't\b/g, '$1 not');
}

export function normalizeSymbolScope(symbol: string, scope: string): string {
  const normSym = String(symbol ?? '').trim().toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9._:/-]/g, '');
  const normScope = String(scope ?? '').trim().toLowerCase().replace(/\\/g, '/').replace(/\s+/g, '_');
  return `${normSym || 'global'}::${normScope || 'issue'}`;
}

export function tokenizeText(text: string): string[] {
  const cleaned = normalizeContractions(String(text ?? ''))
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(cleaned));
}

export interface PolarityAnalysis {
  polarity: 'POSITIVE' | 'NEGATIVE';
  negationCount: number;
  subjectTokens: string[];
  symmetricAntonyms: Map<string, Set<0 | 1>>;
}

export function analyzePolarity(statement: string): PolarityAnalysis {
  const rawTokens = normalizeContractions(String(statement ?? ''))
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  let negationCount = 0;
  const subjectSet = new Set<string>();
  const rawSymmetricSides = new Map<string, Set<0 | 1>>();

  for (const tok of rawTokens) {
    if (NEGATION_WORDS.has(tok) || tok === 'optional') {
      negationCount += 1;
    }
    const ant = ANTONYM_LOOKUP.get(tok);
    if (ant) {
      subjectSet.add(ant.concept);
      if (ant.symmetric) {
        const sides = rawSymmetricSides.get(ant.concept) ?? new Set<0 | 1>();
        sides.add(ant.side);
        rawSymmetricSides.set(ant.concept, sides);
      }
    }
    if (!POLARITY_AUXILIARY_WORDS.has(tok) && !ant) {
      subjectSet.add(tok);
    }
  }

  const flip = negationCount % 2;
  const symmetricAntonyms = new Map<string, Set<0 | 1>>();
  for (const [concept, sides] of rawSymmetricSides.entries()) {
    const flipped = new Set<0 | 1>();
    for (const s of sides) {
      flipped.add((s ^ flip) as 0 | 1);
    }
    symmetricAntonyms.set(concept, flipped);
  }

  return {
    polarity: flip === 1 ? 'NEGATIVE' : 'POSITIVE',
    negationCount,
    subjectTokens: Array.from(subjectSet),
    symmetricAntonyms
  };
}

export function detectPolarityConflict(
  statementA: string,
  statementB: string
): { conflict: boolean; reason?: string } {
  const a = analyzePolarity(statementA);
  const b = analyzePolarity(statementB);

  const overlapTokens = a.subjectTokens.filter((t) => b.subjectTokens.includes(t));
  const nonMetaOverlap = overlapTokens.filter((t) => !t.startsWith('_act:'));
  const subjectJaccard = jaccardSimilarity(a.subjectTokens, b.subjectTokens);

  // Case 1: Non-negation symmetric antonym-pair check (e.g. sync vs async, stateless vs stateful)
  let sharedSymmetricCount = 0;
  let symmetricAgreedCount = 0;
  for (const [concept, sidesA] of a.symmetricAntonyms.entries()) {
    const sidesB = b.symmetricAntonyms.get(concept);
    if (!sidesB) continue;
    sharedSymmetricCount += 1;
    const hasFlip =
      (sidesA.has(0) && sidesB.has(1)) || (sidesA.has(1) && sidesB.has(0));
    const hasAgree =
      (sidesA.has(0) && sidesB.has(0)) || (sidesA.has(1) && sidesB.has(1));
    if (hasFlip && !hasAgree && (nonMetaOverlap.length >= 1 || subjectJaccard >= 0.35)) {
      return {
        conflict: true,
        reason: `Contradictory directive (${concept}) on shared subject [${nonMetaOverlap.slice(0, 4).join(', ')}]`
      };
    }
    if (hasAgree) {
      symmetricAgreedCount += 1;
    }
  }

  // If negation flipped a symmetric antonym to agree with the other statement (e.g. "do not use sync" == "use async"),
  // do not also flag negation mismatch as a false conflict.
  const negationAbsorbedBySymmetricAgreement =
    sharedSymmetricCount > 0 && symmetricAgreedCount === sharedSymmetricCount;

  // Case 2: Explicit opposite negation stance on overlapping subject
  if (
    !negationAbsorbedBySymmetricAgreement &&
    a.polarity !== b.polarity &&
    (subjectJaccard >= 0.25 || nonMetaOverlap.length >= 2)
  ) {
    return {
      conflict: true,
      reason: `Opposite polarity (${a.polarity} vs ${b.polarity}) on shared subject [${(nonMetaOverlap.length > 0 ? nonMetaOverlap : overlapTokens).slice(0, 4).join(', ')}]`
    };
  }

  return { conflict: false };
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

function deterministicAtomId(
  normalizedKey: string,
  clock: VectorClock,
  seq: number,
  existingAtoms: MemoryAtom[]
): string {
  const base = `atom_${normalizedKey.replace(/[^a-z0-9]/g, '_').slice(0, 32)}_${clock.J}_${clock.C}_${clock.A}_${seq}`;
  if (!existingAtoms.some((a) => a.id === base)) {
    return base;
  }
  let suffix = existingAtoms.length;
  while (existingAtoms.some((a) => a.id === `${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export interface ReconcileBatchResult {
  atoms: MemoryAtom[];
  events: ReconciliationEvent[];
  redactionCount: number;
  redactedTypes: string[];
}

/**
 * Mem0-style deterministic reconciliation with bi-temporal tracking & polarity-conflict safety:
 * - Preserves NEGATIVE_KNOWLEDGE ("DO_NOT_RETRY") across agent switches (never deleted/silently overwritten).
 * - Reconciles primarily on explicit (scope, symbol, kind) + optional supersedes_id.
 * - Detects opposite polarity / negation contradictions and flags CONFLICT rather than silently merging/overwriting.
 */
export function reconcileMemoryBatch(
  existingAtoms: MemoryAtom[],
  incomingList: IncomingAtomInput[],
  passport: AgentPassport,
  clock: VectorClock,
  nowIso: string = new Date().toISOString(),
  sourceIssue?: string
): ReconcileBatchResult {
  const atoms = (Array.isArray(existingAtoms) ? existingAtoms : []).map((a) => ({
    ...a,
    tokens: Array.isArray(a.tokens) ? [...a.tokens] : []
  }));
  const events: ReconciliationEvent[] = [];
  let totalRedactions = 0;
  const redactedTypes = new Set<string>();
  const inputs = Array.isArray(incomingList) ? incomingList : [];

  inputs.forEach((rawInput, index) => {
    if (!rawInput || typeof rawInput !== 'object') {
      return;
    }

    const kindRaw = String(rawInput.kind ?? 'CONTEXT_FACT').trim().toUpperCase() as AtomKind;
    const kind: AtomKind = VALID_KINDS.has(kindRaw) ? kindRaw : 'CONTEXT_FACT';
    const symbol = String(rawInput.symbol ?? 'global').trim() || 'global';
    const scope = String(rawInput.scope ?? 'issue').trim() || 'issue';
    const rawStatement = String(rawInput.statement ?? '');
    const rawFailureReason =
      typeof rawInput.failure_reason === 'string' ? rawInput.failure_reason : undefined;

    if (!rawStatement.trim() && !rawInput.explicit_invalidate) {
      return;
    }

    const redStmt = redactString(rawStatement);
    const redFail = rawFailureReason ? redactString(rawFailureReason) : undefined;
    totalRedactions += redStmt.redactionCount + (redFail?.redactionCount ?? 0);
    for (const t of redStmt.redactedTypes) redactedTypes.add(t);
    for (const t of redFail?.redactedTypes ?? []) redactedTypes.add(t);

    const normalizedKey = normalizeSymbolScope(symbol, scope);
    const statement = redStmt.value.trim();
    const tokens = tokenizeText(`${symbol} ${scope} ${statement} ${redFail?.value ?? ''}`);
    const validAt = typeof rawInput.valid_at === 'string' && rawInput.valid_at.trim()
      ? rawInput.valid_at
      : nowIso;

    // 0) Explicit supersedes_id reconciliation
    if (typeof rawInput.supersedes_id === 'string' && rawInput.supersedes_id.trim()) {
      const targetId = rawInput.supersedes_id.trim();
      const target = atoms.find((a) => a.id === targetId);
      if (target) {
        if (target.status === 'DO_NOT_RETRY' && kind !== 'NEGATIVE_KNOWLEDGE') {
          const conflictId = deterministicAtomId(normalizedKey, clock, index, atoms);
          atoms.push({
            id: conflictId,
            kind,
            symbol,
            scope,
            normalized_key: normalizedKey,
            statement,
            tokens,
            valid_at: validAt,
            invalid_at: null,
            ingested_at: nowIso,
            status: 'ACTIVE',
            tier: rawInput.tier ?? (kind === 'CONTRACT' ? 'CORE' : 'ARCHIVAL'),
            passport: { ...passport },
            clock: { ...clock },
            conflicts_with_id: target.id,
            hit_count: 1,
            source_issue: sourceIssue,
            hop_distance: 0
          });
          events.push({
            op: 'CONFLICT',
            atom_id: conflictId,
            target_id: target.id,
            normalized_key: normalizedKey,
            jaccard: Number(jaccardSimilarity(tokens, target.tokens).toFixed(3)),
            reason: `Refused to overwrite DO_NOT_RETRY guardrail (${target.id}); flagged CONFLICT`,
            timestamp: nowIso
          });
          return;
        }

        if (target.status === 'ACTIVE' || target.status === 'DO_NOT_RETRY') {
          target.status = 'SUPERSEDED';
          target.invalid_at = nowIso;
          const newId = deterministicAtomId(normalizedKey, clock, index, atoms);
          atoms.push({
            id: newId,
            kind,
            symbol,
            scope,
            normalized_key: normalizedKey,
            statement,
            tokens,
            valid_at: validAt,
            invalid_at: null,
            ingested_at: nowIso,
            status: kind === 'NEGATIVE_KNOWLEDGE' ? 'DO_NOT_RETRY' : 'ACTIVE',
            tier: rawInput.tier ?? target.tier ?? 'CORE',
            passport: { ...passport },
            clock: { ...clock },
            supersedes_id: target.id,
            ...(kind === 'NEGATIVE_KNOWLEDGE'
              ? {
                  attempt_signature: rawInput.attempt_signature,
                  failure_reason: redFail?.value ?? statement,
                  failure_count: 1
                }
              : {}),
            hit_count: 1,
            source_issue: sourceIssue,
            hop_distance: 0
          });
          events.push({
            op: 'UPDATE',
            atom_id: newId,
            target_id: target.id,
            normalized_key: normalizedKey,
            jaccard: Number(jaccardSimilarity(tokens, target.tokens).toFixed(3)),
            reason: `Superseded atom ${target.id} via explicit supersedes_id`,
            timestamp: nowIso
          });
          return;
        }
      }
    }

    // Match active/do-not-retry atoms on explicit (symbol, scope)
    const candidates = atoms.filter(
      (a) =>
        a.normalized_key === normalizedKey &&
        (a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY')
    );

    // Special preservation invariant for NEGATIVE_KNOWLEDGE:
    // Failed attempts become permanent DO_NOT_RETRY guardrails across agent switches.
    if (kind === 'NEGATIVE_KNOWLEDGE') {
      const negCandidates = candidates.filter((c) => c.kind === 'NEGATIVE_KNOWLEDGE');
      for (const c of negCandidates) {
        const polarityCheck = detectPolarityConflict(c.statement, statement);
        if (polarityCheck.conflict) {
          const conflictId = deterministicAtomId(normalizedKey, clock, index, atoms);
          atoms.push({
            id: conflictId,
            kind: 'NEGATIVE_KNOWLEDGE',
            symbol,
            scope,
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
            conflicts_with_id: c.id,
            hit_count: 1,
            source_issue: sourceIssue,
            hop_distance: 0
          });
          events.push({
            op: 'CONFLICT',
            atom_id: conflictId,
            target_id: c.id,
            normalized_key: normalizedKey,
            jaccard: Number(jaccardSimilarity(tokens, c.tokens).toFixed(3)),
            reason: `Polarity conflict on NEGATIVE_KNOWLEDGE: ${polarityCheck.reason}`,
            timestamp: nowIso
          });
          return;
        }
      }

      let bestMatch: MemoryAtom | null = null;
      let bestJaccard = 0;
      for (const c of negCandidates) {
        const sim = jaccardSimilarity(tokens, c.tokens);
        if (sim > bestJaccard) {
          bestJaccard = sim;
          bestMatch = c;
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

      const newId = deterministicAtomId(normalizedKey, clock, index, atoms);
      const newAtom: MemoryAtom = {
        id: newId,
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol,
        scope,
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

    // Standard deterministic reconciliation on explicit (scope, symbol, kind)
    const compatibleCandidates = candidates.filter((c) => c.kind === kind);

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
      if (invalidatedCount === 0) {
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

    // 2) Explicit polarity/negation conflict check against all active same-(scope, symbol, kind) atoms
    const conflictingCandidate = compatibleCandidates.find(
      (c) => detectPolarityConflict(c.statement, statement).conflict
    );
    if (conflictingCandidate) {
      const conflictDetails = detectPolarityConflict(conflictingCandidate.statement, statement);
      const conflictJaccard = Number(
        jaccardSimilarity(tokens, conflictingCandidate.tokens).toFixed(3)
      );

      // Avoid duplicating an identical same-polarity conflicting assertion if one already exists
      const existingSamePolarity = compatibleCandidates.find(
        (c) =>
          c.id !== conflictingCandidate.id &&
          !detectPolarityConflict(c.statement, statement).conflict &&
          jaccardSimilarity(tokens, c.tokens) >= 0.88
      );

      if (existingSamePolarity) {
        existingSamePolarity.hit_count = (existingSamePolarity.hit_count ?? 1) + 1;
        existingSamePolarity.ingested_at = nowIso;
        events.push({
          op: 'CONFLICT',
          atom_id: existingSamePolarity.id,
          target_id: conflictingCandidate.id,
          normalized_key: normalizedKey,
          jaccard: conflictJaccard,
          reason: `${conflictDetails.reason ?? 'Opposite polarity conflict'} (pass supersedes_id="${conflictingCandidate.id}" to resolve)`,
          timestamp: nowIso
        });
        return;
      }

      const newId = deterministicAtomId(normalizedKey, clock, index, atoms);
      atoms.push({
        id: newId,
        kind,
        symbol,
        scope,
        normalized_key: normalizedKey,
        statement,
        tokens,
        valid_at: validAt,
        invalid_at: null,
        ingested_at: nowIso,
        status: 'ACTIVE',
        tier: rawInput.tier ?? conflictingCandidate.tier ?? (kind === 'CONTRACT' ? 'CORE' : 'ARCHIVAL'),
        passport: { ...passport },
        clock: { ...clock },
        conflicts_with_id: conflictingCandidate.id,
        hit_count: 1,
        source_issue: sourceIssue,
        hop_distance: 0
      });
      events.push({
        op: 'CONFLICT',
        atom_id: newId,
        target_id: conflictingCandidate.id,
        normalized_key: normalizedKey,
        jaccard: conflictJaccard,
        reason: `${conflictDetails.reason ?? 'Opposite polarity conflict'} (preserved ${conflictingCandidate.id}; pass supersedes_id to resolve)`,
        timestamp: nowIso
      });
      return;
    }

    let bestMatch: MemoryAtom | null = null;
    let bestJaccard = 0;

    for (const c of compatibleCandidates) {
      const sim = jaccardSimilarity(tokens, c.tokens);
      if (sim >= bestJaccard) {
        bestJaccard = sim;
        bestMatch = c;
      }
    }

    // 3) High lexical overlap (same polarity) -> NOOP (duplicate suppressed)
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

    // 4) Moderate overlap (same polarity) -> UPDATE (bi-temporally supersede old atom, add refined atom)
    if (bestMatch && bestJaccard >= 0.45) {
      bestMatch.status = 'SUPERSEDED';
      bestMatch.invalid_at = nowIso;
      const newId = deterministicAtomId(normalizedKey, clock, index, atoms);
      atoms.push({
        id: newId,
        kind,
        symbol,
        scope,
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

    // 5) Same (symbol, scope, kind), compatible polarity, divergent topic (< 0.45) -> INVALIDATE old & ADD new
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

    const newId = deterministicAtomId(normalizedKey, clock, index, atoms);
    atoms.push({
      id: newId,
      kind,
      symbol,
      scope,
      normalized_key: normalizedKey,
      statement,
      tokens,
      valid_at: validAt,
      invalid_at: null,
      ingested_at: nowIso,
      status: 'ACTIVE',
      tier: rawInput.tier ?? (kind === 'CONTRACT' ? 'CORE' : 'ARCHIVAL'),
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
