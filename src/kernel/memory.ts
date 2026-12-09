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

// Explicit clause-level negators (invert polarity without being antonym concepts themselves)
const EXPLICIT_NEGATORS = new Set([
  'not', 'no', 'never', 'neither', 'nor', 'none', 'without',
  'refuse', 'refused', 'refusing'
]);

// Negative action verbs (act as clause negators AND carry an antonym side=1 concept)
const NEGATIVE_ACTION_VERBS = new Set([
  'avoid', 'avoiding', 'avoided',
  'forbid', 'forbidden', 'forbidding',
  'prohibit', 'prohibited', 'prohibiting',
  'ban', 'banned', 'banning',
  'disallow', 'disallowed', 'disallowing',
  'disable', 'disabled', 'disabling',
  'deactivate', 'deactivated', 'deactivating',
  'prevent', 'prevented', 'preventing',
  'skip', 'skipped', 'skipping',
  'omit', 'omitted', 'omitting',
  'bypass', 'bypassed', 'bypassing',
  'reject', 'rejected', 'rejecting',
  'deny', 'denied', 'denying',
  'block', 'blocked', 'blocking',
  'stop', 'stopped', 'stopping',
  'exclude', 'excluded', 'excluding',
  'remove', 'removed', 'removing',
  'drop', 'dropped', 'dropping',
  'delete', 'deleted', 'deleting',
  'deprecate', 'deprecated', 'deprecating'
]);

const POLARITY_AUXILIARY_WORDS = new Set([
  ...STOP_WORDS,
  ...EXPLICIT_NEGATORS,
  ...NEGATIVE_ACTION_VERBS,
  'do', 'does', 'did', 'must', 'should', 'can', 'could', 'will', 'would',
  'may', 'might', 'shall', 'always', 'only', 'please', 'use', 'using', 'used',
  'keep', 'keeping', 'kept', 'retain', 'retaining', 'retained',
  'preserve', 'preserving', 'preserved', 'make', 'ensure', 'set',
  'enable', 'enabled', 'enabling', 'activate', 'activated', 'activating',
  'allow', 'allowed', 'allowing', 'permit', 'permitted', 'permitting',
  'require', 'required', 'requiring', 'mandatory', 'optional',
  'include', 'included', 'including', 'encrypt', 'encrypted', 'encrypting',
  'unencrypted', 'plaintext', 'cleartext', 'true', 'false'
]);

const ANTONYM_PAIRS: Array<{ concept: string; pos: string[]; neg: string[] }> = [
  {
    concept: '_act:enable',
    pos: ['enable', 'enabled', 'enabling', 'activate', 'activated', 'activating'],
    neg: ['disable', 'disabled', 'disabling', 'deactivate', 'deactivated', 'deactivating']
  },
  {
    concept: '_act:permit',
    pos: ['allow', 'allowed', 'allowing', 'permit', 'permitted', 'permitting'],
    neg: [
      'deny', 'denied', 'denying',
      'disallow', 'disallowed', 'disallowing',
      'forbid', 'forbidden', 'forbidding',
      'prohibit', 'prohibited', 'prohibiting',
      'block', 'blocked', 'blocking',
      'reject', 'rejected', 'rejecting',
      'ban', 'banned', 'banning'
    ]
  },
  {
    concept: '_act:require',
    pos: ['require', 'required', 'requiring', 'always', 'mandatory'],
    neg: ['optional', 'skip', 'skipped', 'skipping', 'omit', 'omitted', 'omitting', 'bypass', 'bypassed', 'bypassing']
  },
  {
    concept: '_act:encrypt',
    pos: ['encrypt', 'encrypted', 'encrypting'],
    neg: ['unencrypted', 'plaintext', 'cleartext']
  },
  {
    concept: '_act:include',
    pos: ['include', 'included', 'including'],
    neg: ['exclude', 'excluded', 'excluding', 'omit', 'omitted', 'omitting']
  },
  {
    concept: '_act:use',
    pos: [
      'use', 'using', 'used',
      'keep', 'keeping', 'kept',
      'retain', 'retaining', 'retained',
      'preserve', 'preserving', 'preserved'
    ],
    neg: [
      'avoid', 'avoiding', 'avoided',
      'ban', 'banned', 'banning',
      'remove', 'removing', 'removed',
      'drop', 'dropped', 'dropping',
      'stop', 'stopped', 'stopping',
      'delete', 'deleted', 'deleting',
      'deprecate', 'deprecated', 'deprecating'
    ]
  },
  { concept: '_act:bool', pos: ['true'], neg: ['false'] },
  { concept: '_act:sync', pos: ['sync', 'synchronous'], neg: ['async', 'asynchronous'] },
  { concept: '_act:state', pos: ['stateful'], neg: ['stateless'] },
  { concept: '_act:mut', pos: ['mutable'], neg: ['immutable'] }
];

const ANTONYM_LOOKUP = new Map<string, { concept: string; side: 0 | 1 }>();
for (const pair of ANTONYM_PAIRS) {
  for (const w of pair.pos) ANTONYM_LOOKUP.set(w, { concept: pair.concept, side: 0 });
  for (const w of pair.neg) ANTONYM_LOOKUP.set(w, { concept: pair.concept, side: 1 });
}

function normalizeContractions(text: string): string {
  return text
    .replace(/\u2019/g, "'")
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
    .map((t) => t.trim().replace(/[.:]+$/, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(cleaned));
}

export interface ClausePolarity {
  polarity: 'POSITIVE' | 'NEGATIVE';
  negationCount: number;
  subjectTokens: string[];
  nonMetaTokens: string[];
  antonymSides: Map<string, Set<0 | 1>>;
}

export interface PolarityAnalysis {
  polarity: 'POSITIVE' | 'NEGATIVE';
  negationCount: number;
  subjectTokens: string[];
  antonymSides: Map<string, Set<0 | 1>>;
  clauses: ClausePolarity[];
}

const CLAUSE_STARTER_LOOKAHEAD =
  '(?=(?:do|does|did|never|not|no|neither|nor|none|without|avoid|avoiding|avoided|disable|disabled|disabling|deactivate|deactivated|deactivating|enable|enabled|enabling|activate|activated|activating|use|using|used|keep|keeping|kept|retain|retaining|retained|preserve|preserving|preserved|remove|removing|removed|drop|dropped|dropping|delete|deleted|deleting|deprecate|deprecated|deprecating|allow|allowed|allowing|permit|permitted|permitting|deny|denied|denying|disallow|disallowed|disallowing|forbid|forbidden|forbidding|prohibit|prohibited|prohibiting|block|blocked|blocking|reject|rejected|rejecting|ban|banned|banning|stop|stopped|stopping|prevent|prevented|preventing|exclude|excluded|excluding|include|included|including|require|required|requiring|skip|skipped|skipping|omit|omitted|omitting|bypass|bypassed|bypassing|must|should|can|could|will|would|may|might|shall|always|only|please|make|ensure|set|encrypt|encrypted|encrypting|store|run|import|refuse|refused|refusing)\\b)';

const CLAUSE_SPLIT_RE = new RegExp(
  `;|(?<!\\b(?:e\\.g|i\\.e|etc|vs))[.!?](?=\\s|$)|\\s+(?:and|but)\\s+${CLAUSE_STARTER_LOOKAHEAD}|,\\s+${CLAUSE_STARTER_LOOKAHEAD}`
);

function splitClauses(normalizedText: string): string[] {
  return normalizedText
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);
}

function analyzeSingleClause(clauseText: string): ClausePolarity {
  const rawTokens = clauseText
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim().replace(/[.:]+$/, ''))
    .filter((t) => t.length >= 2);

  let negationCount = 0;
  for (const tok of rawTokens) {
    if (EXPLICIT_NEGATORS.has(tok) || NEGATIVE_ACTION_VERBS.has(tok)) {
      negationCount += 1;
    }
  }

  const subjectSet = new Set<string>();
  const nonMetaSet = new Set<string>();
  const antonymSides = new Map<string, Set<0 | 1>>();

  for (const tok of rawTokens) {
    const ant = ANTONYM_LOOKUP.get(tok);
    if (ant) {
      subjectSet.add(ant.concept);
      const effectiveFlips = (negationCount - (NEGATIVE_ACTION_VERBS.has(tok) ? 1 : 0)) % 2;
      const effectiveSide = (ant.side ^ effectiveFlips) as 0 | 1;
      const sides = antonymSides.get(ant.concept) ?? new Set<0 | 1>();
      sides.add(effectiveSide);
      antonymSides.set(ant.concept, sides);
    }
    if (!POLARITY_AUXILIARY_WORDS.has(tok) && !ant) {
      subjectSet.add(tok);
      nonMetaSet.add(tok);
    }
  }

  // Attribute-only negative marker (e.g. "Store tokens in plaintext", "Make PKCE optional")
  const hasUnflippedNegAttr =
    negationCount === 0 &&
    Array.from(antonymSides.values()).some((sides) => sides.has(1));

  return {
    polarity: negationCount % 2 === 1 || hasUnflippedNegAttr ? 'NEGATIVE' : 'POSITIVE',
    negationCount,
    subjectTokens: Array.from(subjectSet),
    nonMetaTokens: Array.from(nonMetaSet),
    antonymSides
  };
}

export function analyzePolarity(statement: string): PolarityAnalysis {
  const normalized = normalizeContractions(String(statement ?? ''));
  const rawClauses = splitClauses(normalized);
  const clauses = (rawClauses.length > 0 ? rawClauses : [normalized]).map(analyzeSingleClause);

  const subjectSet = new Set<string>();
  const antonymSides = new Map<string, Set<0 | 1>>();
  let totalNegations = 0;

  for (const cl of clauses) {
    totalNegations += cl.negationCount;
    for (const s of cl.subjectTokens) subjectSet.add(s);
    for (const [concept, sides] of cl.antonymSides.entries()) {
      const merged = antonymSides.get(concept) ?? new Set<0 | 1>();
      for (const side of sides) merged.add(side);
      antonymSides.set(concept, merged);
    }
  }

  const anyNegClause = clauses.some((c) => c.polarity === 'NEGATIVE');
  const allPosClause = clauses.every((c) => c.polarity === 'POSITIVE');

  return {
    polarity: allPosClause ? 'POSITIVE' : anyNegClause ? 'NEGATIVE' : 'POSITIVE',
    negationCount: totalNegations,
    subjectTokens: Array.from(subjectSet),
    antonymSides,
    clauses
  };
}

const ATTRIBUTE_CONCEPTS = new Set([
  '_act:sync',
  '_act:state',
  '_act:mut',
  '_act:encrypt',
  '_act:bool',
  '_act:require'
]);
const CARRIER_CONCEPTS = new Set(['_act:use', '_act:permit', '_act:include']);

function compareClausePolarity(
  ca: ClausePolarity,
  cb: ClausePolarity,
  sameSymbolScope: boolean
): { conflict: boolean; reason?: string } {
  const overlapTokens = ca.subjectTokens.filter((t) => cb.subjectTokens.includes(t));
  const nonMetaOverlap = ca.nonMetaTokens.filter((t) => cb.nonMetaTokens.includes(t));
  const subjectJaccard = jaccardSimilarity(ca.subjectTokens, cb.subjectTokens);
  const minSubj = Math.max(1, Math.min(ca.subjectTokens.length, cb.subjectTokens.length));
  const overlapRatio = overlapTokens.length / minSubj;
  const bothHaveDisjointNouns =
    ca.nonMetaTokens.length > 0 &&
    cb.nonMetaTokens.length > 0 &&
    nonMetaOverlap.length === 0;

  // Case 1: Compare shared antonym concepts (supports asymmetric AND symmetric concepts!)
  let sharedConceptCount = 0;
  let conceptAgreedCount = 0;
  let attributeAgreedCount = 0;
  let attributeConflictCount = 0;
  const conceptConflicts: string[] = [];

  for (const [concept, sidesA] of ca.antonymSides.entries()) {
    const sidesB = cb.antonymSides.get(concept);
    if (!sidesB) continue;
    sharedConceptCount += 1;
    const hasFlip =
      (sidesA.has(0) && sidesB.has(1)) || (sidesA.has(1) && sidesB.has(0));
    const hasAgree =
      (sidesA.has(0) && sidesB.has(0)) || (sidesA.has(1) && sidesB.has(1));

    if (hasFlip && !hasAgree) {
      conceptConflicts.push(concept);
      if (ATTRIBUTE_CONCEPTS.has(concept)) attributeConflictCount += 1;
    } else if (hasAgree) {
      conceptAgreedCount += 1;
      if (ATTRIBUTE_CONCEPTS.has(concept)) attributeAgreedCount += 1;
    }
  }

  // If a concrete attribute antonym agrees (e.g. "do not use synchronous" == "use asynchronous",
  // "avoid plaintext" == "encrypt"), absorb a negation flip on a neutral carrier verb ("use"/"permit").
  const attributeAbsorbsCarrierFlip =
    attributeAgreedCount > 0 &&
    attributeConflictCount === 0 &&
    ca.negationCount !== cb.negationCount;

  const effectiveConflicts = attributeAbsorbsCarrierFlip
    ? conceptConflicts.filter((c) => !CARRIER_CONCEPTS.has(c))
    : conceptConflicts;

  const allowPronominalSameScope =
    sameSymbolScope && !bothHaveDisjointNouns;

  if (
    effectiveConflicts.length > 0 &&
    (nonMetaOverlap.length >= 1 || subjectJaccard >= 0.35 || allowPronominalSameScope)
  ) {
    return {
      conflict: true,
      reason: `Contradictory directive (${effectiveConflicts[0]}) on shared subject [${nonMetaOverlap.slice(0, 4).join(', ') || 'same-symbol'}]`
    };
  }

  // If clause negation flipped an antonym to agree with the other statement (e.g. "do not use sync" == "use async", "avoid plaintext" == "encrypt"),
  // do not report a false polarity mismatch.
  const negationAbsorbedByAgreement =
    (sharedConceptCount > 0 && conceptAgreedCount === sharedConceptCount) ||
    (attributeAbsorbsCarrierFlip && effectiveConflicts.length === 0);

  // Case 2: Opposite polarity on overlapping subject
  const hasSubjectOverlap = sameSymbolScope
    ? nonMetaOverlap.length >= 1 ||
      (allowPronominalSameScope && overlapTokens.length >= 1 && overlapRatio >= 0.4)
    : subjectJaccard >= 0.25 || nonMetaOverlap.length >= 2;

  if (!negationAbsorbedByAgreement && ca.polarity !== cb.polarity && hasSubjectOverlap) {
    return {
      conflict: true,
      reason: `Opposite polarity (${ca.polarity} vs ${cb.polarity}) on shared subject [${(nonMetaOverlap.length > 0 ? nonMetaOverlap : overlapTokens).slice(0, 4).join(', ')}]`
    };
  }

  return { conflict: false };
}

export function detectPolarityConflict(
  statementA: string,
  statementB: string,
  options: { sameSymbolScope?: boolean } = {}
): { conflict: boolean; reason?: string } {
  const a = analyzePolarity(statementA);
  const b = analyzePolarity(statementB);
  const sameScope = Boolean(options.sameSymbolScope);

  for (const ca of a.clauses) {
    for (const cb of b.clauses) {
      const res = compareClausePolarity(ca, cb, sameScope);
      if (res.conflict) {
        return res;
      }
    }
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

function getAtomTokens(atom: MemoryAtom): string[] {
  if (Array.isArray(atom.tokens) && atom.tokens.length > 0) {
    return atom.tokens;
  }
  return tokenizeText(`${atom.symbol} ${atom.scope} ${atom.statement} ${atom.failure_reason ?? ''}`);
}

function isDirectiveKind(kind: AtomKind): boolean {
  return kind === 'CONTRACT' || kind === 'DECISION' || kind === 'NEGATIVE_KNOWLEDGE';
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
 * - Detects opposite polarity / negation contradictions across same (scope, symbol) directives and flags CONFLICT rather than silently merging/overwriting.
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
            jaccard: Number(jaccardSimilarity(tokens, getAtomTokens(target)).toFixed(3)),
            reason: `Refused to overwrite DO_NOT_RETRY guardrail (${target.id}); flagged CONFLICT`,
            timestamp: nowIso
          });
          return;
        }

        if (target.status === 'ACTIVE' || target.status === 'DO_NOT_RETRY') {
          target.status = 'SUPERSEDED';
          target.invalid_at = nowIso;

          // Clean up any complementary active atom that only existed as the conflict counterpart of `target`
          // (in either direction of conflicts_with_id), while preserving DO_NOT_RETRY guardrails unless replaced by NEGATIVE_KNOWLEDGE.
          for (const sibling of atoms) {
            const siblingEligible =
              sibling.status === 'ACTIVE' ||
              (sibling.status === 'DO_NOT_RETRY' && kind === 'NEGATIVE_KNOWLEDGE');
            const isLinkedConflictSibling =
              sibling.conflicts_with_id === target.id || target.conflicts_with_id === sibling.id;
            const matchesScopeKey =
              sibling.normalized_key === normalizedKey || sibling.normalized_key === target.normalized_key;
            if (
              sibling.id !== target.id &&
              matchesScopeKey &&
              siblingEligible &&
              isLinkedConflictSibling &&
              !detectPolarityConflict(sibling.statement, statement, { sameSymbolScope: true }).conflict
            ) {
              sibling.status = 'SUPERSEDED';
              sibling.invalid_at = nowIso;
            }
          }

          const remainingConflict = atoms.find(
            (other) =>
              other.id !== target.id &&
              (other.normalized_key === normalizedKey || other.normalized_key === target.normalized_key) &&
              (other.status === 'ACTIVE' || other.status === 'DO_NOT_RETRY') &&
              (kind === other.kind || (isDirectiveKind(kind) && isDirectiveKind(other.kind))) &&
              detectPolarityConflict(other.statement, statement, { sameSymbolScope: true }).conflict
          );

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
            ...(remainingConflict ? { conflicts_with_id: remainingConflict.id } : {}),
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
            jaccard: Number(jaccardSimilarity(tokens, getAtomTokens(target)).toFixed(3)),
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
      const directiveCandidates = candidates.filter((c) => isDirectiveKind(c.kind));
      const conflictTarget = directiveCandidates.find(
        (c) => detectPolarityConflict(c.statement, statement, { sameSymbolScope: true }).conflict
      );

      if (conflictTarget) {
        const polarityCheck = detectPolarityConflict(conflictTarget.statement, statement, { sameSymbolScope: true });
        const existingSameNeg = negCandidates.find(
          (c) =>
            c.id !== conflictTarget.id &&
            !detectPolarityConflict(c.statement, statement, { sameSymbolScope: true }).conflict &&
            jaccardSimilarity(tokens, getAtomTokens(c)) >= 0.72
        );
        if (existingSameNeg) {
          existingSameNeg.failure_count = (existingSameNeg.failure_count ?? 1) + 1;
          existingSameNeg.hit_count = (existingSameNeg.hit_count ?? 1) + 1;
          existingSameNeg.ingested_at = nowIso;
          events.push({
            op: 'CONFLICT',
            atom_id: existingSameNeg.id,
            target_id: conflictTarget.id,
            normalized_key: normalizedKey,
            jaccard: Number(jaccardSimilarity(tokens, getAtomTokens(conflictTarget)).toFixed(3)),
            reason: `Polarity conflict on NEGATIVE_KNOWLEDGE: ${polarityCheck.reason}`,
            timestamp: nowIso
          });
          return;
        }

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
          conflicts_with_id: conflictTarget.id,
          hit_count: 1,
          source_issue: sourceIssue,
          hop_distance: 0
        });
        events.push({
          op: 'CONFLICT',
          atom_id: conflictId,
          target_id: conflictTarget.id,
          normalized_key: normalizedKey,
          jaccard: Number(jaccardSimilarity(tokens, getAtomTokens(conflictTarget)).toFixed(3)),
          reason: `Polarity conflict on NEGATIVE_KNOWLEDGE: ${polarityCheck.reason}`,
          timestamp: nowIso
        });
        return;
      }

      let bestMatch: MemoryAtom | null = null;
      let bestJaccard = 0;
      for (const c of negCandidates) {
        const sim = jaccardSimilarity(tokens, getAtomTokens(c));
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
        if (bestMatch.tokens.length === 0) bestMatch.tokens = tokens;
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
          jaccard: Number(jaccardSimilarity(tokens, getAtomTokens(c)).toFixed(3)),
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

    // 2) Explicit polarity/negation conflict check against active same-(scope, symbol) atoms
    // Checks same-kind first, plus cross-kind directives (CONTRACT/DECISION/DO_NOT_RETRY) on the same (scope, symbol)
    const polarityPool = isDirectiveKind(kind)
      ? [
          ...compatibleCandidates,
          ...candidates.filter((c) => c.kind !== kind && isDirectiveKind(c.kind))
        ]
      : compatibleCandidates;

    const conflictingCandidate = polarityPool.find(
      (c) => detectPolarityConflict(c.statement, statement, { sameSymbolScope: true }).conflict
    );
    if (conflictingCandidate) {
      const conflictDetails = detectPolarityConflict(conflictingCandidate.statement, statement, {
        sameSymbolScope: true
      });
      const conflictJaccard = Number(
        jaccardSimilarity(tokens, getAtomTokens(conflictingCandidate)).toFixed(3)
      );

      // Avoid duplicating an identical same-polarity conflicting assertion if one already exists
      const existingSamePolarity = compatibleCandidates.find(
        (c) =>
          c.id !== conflictingCandidate.id &&
          !detectPolarityConflict(c.statement, statement, { sameSymbolScope: true }).conflict &&
          jaccardSimilarity(tokens, getAtomTokens(c)) >= 0.88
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
      const sim = jaccardSimilarity(tokens, getAtomTokens(c));
      if (sim >= bestJaccard) {
        bestJaccard = sim;
        bestMatch = c;
      }
    }

    // 3) High lexical overlap (same polarity) -> NOOP (duplicate suppressed)
    if (bestMatch && bestJaccard >= 0.88) {
      bestMatch.hit_count = (bestMatch.hit_count ?? 1) + 1;
      bestMatch.ingested_at = nowIso;
      if (bestMatch.tokens.length === 0) bestMatch.tokens = tokens;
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
