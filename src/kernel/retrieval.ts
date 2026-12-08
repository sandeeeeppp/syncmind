import { tokenizeText } from './memory';
import type { ArchivalPointer, MemoryAtom } from './types';

export type PriorityTier = 1 | 2 | 3 | 4;

export interface RankedAtom {
  atom: MemoryAtom;
  priority_tier: PriorityTier;
  bm25_score: number;
  rrf_score: number;
  hop_distance: number;
  estimated_tokens: number;
}

export interface RetrievalOptions {
  query: string;
  tokenBudget: number;
  filesTouched?: string[];
  focusSymbols?: string[];
  page?: number;
  pageSize?: number;
  k1?: number;
  b?: number;
  rrfK?: number;
}

export interface RetrievalResult {
  core_pinned: RankedAtom[];
  selected: RankedAtom[];
  archival_pointers: ArchivalPointer[];
  total_archival: number;
  used_tokens: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function normalizeScopePath(p: string): string {
  return String(p ?? '')
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/');
}

export function matchesFilesOrSymbols(
  atom: MemoryAtom,
  filesTouched: string[],
  focusSymbols: string[]
): boolean {
  const atomScope = normalizeScopePath(atom.scope);
  const atomSym = String(atom.symbol ?? '').trim().toLowerCase();

  if (atomScope && atomScope !== 'issue' && filesTouched.length > 0) {
    for (const rawFile of filesTouched) {
      const f = normalizeScopePath(rawFile);
      if (!f) continue;
      if (atomScope === f || atomScope.endsWith(`/${f}`) || f.endsWith(`/${atomScope}`)) {
        return true;
      }
    }
  }

  if (atomSym && atomSym !== 'global' && focusSymbols.length > 0) {
    for (const rawSym of focusSymbols) {
      const s = String(rawSym ?? '').trim().toLowerCase();
      if (!s) continue;
      if (atomSym === s || atomSym.startsWith(`${s}.`) || s.startsWith(`${atomSym}.`)) {
        return true;
      }
    }
  }

  return false;
}

export function computeBm25Scores(
  docs: Array<{ id: string; tokens: string[] }>,
  queryTokens: string[],
  k1: number = 1.5,
  b: number = 0.75
): Map<string, number> {
  const scores = new Map<string, number>();
  if (docs.length === 0 || queryTokens.length === 0) {
    for (const d of docs) scores.set(d.id, 0);
    return scores;
  }

  const N = docs.length;
  const avgdl = docs.reduce((acc, d) => acc + d.tokens.length, 0) / Math.max(1, N);

  // Document frequency per query term
  const df = new Map<string, number>();
  for (const qt of queryTokens) {
    let count = 0;
    for (const d of docs) {
      if (d.tokens.includes(qt)) count += 1;
    }
    df.set(qt, count);
  }

  for (const doc of docs) {
    const dl = doc.tokens.length || 1;
    // Term frequency map
    const tfMap = new Map<string, number>();
    for (const t of doc.tokens) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }

    let score = 0;
    for (const qt of queryTokens) {
      const tf = tfMap.get(qt) ?? 0;
      if (tf === 0) continue;
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = tf + k1 * (1 - b + (b * dl) / Math.max(1, avgdl));
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    scores.set(doc.id, score);
  }

  return scores;
}

/**
 * Pure-TS BM25 + RRF + Deterministic 4-Tier Priority Packing & Archival Paging:
 * - Tier 1: Active DO_NOT_RETRY negative knowledge (never dropped unless budget cannot fit a single entry)
 * - Tier 2: Active constraints/decisions matching current filesTouched / symbols
 * - Tier 3: Active decisions/contracts & core constraints
 * - Tier 4: Remaining ranked archival history trimmed cleanly to tokenBudget
 */
export function retrieveWithBm25Rrf(
  atoms: MemoryAtom[],
  options: RetrievalOptions
): RetrievalResult {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, Math.min(25, options.pageSize ?? 6));
  const rrfK = options.rrfK ?? 60;
  const budget = Math.max(1, Math.floor(options.tokenBudget));

  // Only consider ACTIVE or DO_NOT_RETRY atoms for live working memory retrieval
  const liveAtoms = atoms.filter((a) => a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY');
  const queryTokens = tokenizeText(options.query);
  const filesTouched = options.filesTouched ?? [];
  const focusSymbols = options.focusSymbols ?? [];

  const bm25Map = computeBm25Scores(
    liveAtoms.map((a) => ({
      id: a.id,
      tokens: a.tokens.length > 0 ? a.tokens : tokenizeText(`${a.symbol} ${a.scope} ${a.statement}`)
    })),
    queryTokens,
    options.k1 ?? 1.5,
    options.b ?? 0.75
  );

  // Ranker 1: BM25 descending
  const byBm25 = [...liveAtoms].sort(
    (a, b) => (bm25Map.get(b.id) ?? 0) - (bm25Map.get(a.id) ?? 0) || b.ingested_at.localeCompare(a.ingested_at)
  );

  // Ranker 2: Graph proximity (hop_distance ascending: 0 -> 1 -> 2)
  const byHop = [...liveAtoms].sort(
    (a, b) => (a.hop_distance ?? 0) - (b.hop_distance ?? 0) || b.ingested_at.localeCompare(a.ingested_at)
  );

  // Ranker 3: Priority & Recency (DO_NOT_RETRY and CONTRACT boosted, then newest ingested_at)
  const kindWeight = (atom: MemoryAtom): number => {
    if (atom.status === 'DO_NOT_RETRY' || atom.kind === 'NEGATIVE_KNOWLEDGE') return 3;
    if (atom.kind === 'CONTRACT') return 2;
    if (atom.kind === 'DECISION') return 1;
    return 0;
  };
  const byPriority = [...liveAtoms].sort(
    (a, b) => kindWeight(b) - kindWeight(a) || b.ingested_at.localeCompare(a.ingested_at)
  );

  const rankBm25 = new Map<string, number>();
  byBm25.forEach((a, idx) => rankBm25.set(a.id, idx + 1));

  const rankHop = new Map<string, number>();
  byHop.forEach((a, idx) => rankHop.set(a.id, idx + 1));

  const rankPriority = new Map<string, number>();
  byPriority.forEach((a, idx) => rankPriority.set(a.id, idx + 1));

  const classifyTier = (atom: MemoryAtom): PriorityTier => {
    if (atom.status === 'DO_NOT_RETRY' || atom.kind === 'NEGATIVE_KNOWLEDGE') return 1;
    const isConstraintOrDecision =
      atom.kind === 'CONTRACT' || atom.kind === 'DECISION' || atom.tier === 'CORE';
    if (isConstraintOrDecision && matchesFilesOrSymbols(atom, filesTouched, focusSymbols)) {
      return 2;
    }
    if (isConstraintOrDecision) {
      return 3;
    }
    return 4;
  };

  const ranked: RankedAtom[] = liveAtoms.map((atom) => {
    const r1 = rankBm25.get(atom.id) ?? liveAtoms.length;
    const r2 = rankHop.get(atom.id) ?? liveAtoms.length;
    const r3 = rankPriority.get(atom.id) ?? liveAtoms.length;
    const rrf = 1 / (rrfK + r1) + 1 / (rrfK + r2) + 1 / (rrfK + r3);
    return {
      atom,
      priority_tier: classifyTier(atom),
      bm25_score: Number((bm25Map.get(atom.id) ?? 0).toFixed(4)),
      rrf_score: Number(rrf.toFixed(6)),
      hop_distance: atom.hop_distance ?? 0,
      estimated_tokens: estimateTokens(`${atom.symbol} ${atom.scope} ${atom.statement}`)
    };
  });

  const tier1 = ranked
    .filter((r) => r.priority_tier === 1)
    .sort(
      (a, b) =>
        a.hop_distance - b.hop_distance ||
        (b.atom.failure_count ?? 1) - (a.atom.failure_count ?? 1) ||
        b.rrf_score - a.rrf_score ||
        b.atom.ingested_at.localeCompare(a.atom.ingested_at)
    );

  const tier2 = ranked
    .filter((r) => r.priority_tier === 2)
    .sort(
      (a, b) =>
        kindWeight(b.atom) - kindWeight(a.atom) ||
        a.hop_distance - b.hop_distance ||
        b.rrf_score - a.rrf_score ||
        b.atom.ingested_at.localeCompare(a.atom.ingested_at)
    );

  const tier3 = ranked
    .filter((r) => r.priority_tier === 3)
    .sort(
      (a, b) =>
        kindWeight(b.atom) - kindWeight(a.atom) ||
        a.hop_distance - b.hop_distance ||
        b.atom.ingested_at.localeCompare(a.atom.ingested_at) ||
        b.rrf_score - a.rrf_score
    );

  const tier4 = ranked
    .filter((r) => r.priority_tier === 4)
    .sort(
      (a, b) =>
        b.rrf_score - a.rrf_score ||
        a.hop_distance - b.hop_distance ||
        b.atom.ingested_at.localeCompare(a.atom.ingested_at)
    );

  const corePinned: RankedAtom[] = [];
  const selected: RankedAtom[] = [];
  const overflowArchival: RankedAtom[] = [];
  let usedTokens = 0;

  // Strict tier-ordered packing: Tier 1 -> Tier 2 -> Tier 3 -> Tier 4
  const orderedTiers = [...tier1, ...tier2, ...tier3, ...tier4];
  for (const item of orderedTiers) {
    if (usedTokens + item.estimated_tokens <= budget) {
      selected.push(item);
      if (item.priority_tier <= 3) {
        corePinned.push(item);
      }
      usedTokens += item.estimated_tokens;
    } else {
      overflowArchival.push(item);
    }
  }

  // Paginate overflow archival pointers
  const start = (page - 1) * pageSize;
  const pageSlice = overflowArchival.slice(start, start + pageSize);
  const archivalPointers: ArchivalPointer[] = pageSlice.map((r) => ({
    id: r.atom.id,
    kind: r.atom.kind,
    symbol: r.atom.symbol,
    scope: r.atom.scope,
    estimated_tokens: r.estimated_tokens,
    page
  }));

  return {
    core_pinned: corePinned,
    selected,
    archival_pointers: archivalPointers,
    total_archival: overflowArchival.length,
    used_tokens: usedTokens,
    page,
    page_size: pageSize,
    has_more: start + pageSize < overflowArchival.length
  };
}
