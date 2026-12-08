import { tokenizeText } from './memory';
import type { ArchivalPointer, MemoryAtom } from './types';

export interface RankedAtom {
  atom: MemoryAtom;
  bm25_score: number;
  rrf_score: number;
  hop_distance: number;
  estimated_tokens: number;
}

export interface RetrievalOptions {
  query: string;
  tokenBudget: number;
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
 * Pure-TS BM25 + RRF + Letta-style Core vs Archival paging over primary + 1-2 hop neighbor atoms.
 */
export function retrieveWithBm25Rrf(
  atoms: MemoryAtom[],
  options: RetrievalOptions
): RetrievalResult {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, Math.min(25, options.pageSize ?? 6));
  const rrfK = options.rrfK ?? 60;

  // Only consider ACTIVE or DO_NOT_RETRY atoms for live working memory retrieval
  const liveAtoms = atoms.filter((a) => a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY');
  const queryTokens = tokenizeText(options.query);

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

  const ranked: RankedAtom[] = liveAtoms
    .map((atom) => {
      const r1 = rankBm25.get(atom.id) ?? liveAtoms.length;
      const r2 = rankHop.get(atom.id) ?? liveAtoms.length;
      const r3 = rankPriority.get(atom.id) ?? liveAtoms.length;
      const rrf = 1 / (rrfK + r1) + 1 / (rrfK + r2) + 1 / (rrfK + r3);
      return {
        atom,
        bm25_score: Number((bm25Map.get(atom.id) ?? 0).toFixed(4)),
        rrf_score: Number(rrf.toFixed(6)),
        hop_distance: atom.hop_distance ?? 0,
        estimated_tokens: estimateTokens(`${atom.symbol} ${atom.scope} ${atom.statement}`)
      };
    })
    .sort((a, b) => b.rrf_score - a.rrf_score || a.hop_distance - b.hop_distance);

  // Letta-style Core vs Archival paging
  const corePinned: RankedAtom[] = [];
  const selected: RankedAtom[] = [];
  const overflowArchival: RankedAtom[] = [];

  let usedTokens = 0;

  // Phase 1: Pin CORE & DO_NOT_RETRY guardrails up to 65% of budget (always include top dead-ends)
  const coreBudget = Math.max(120, Math.floor(options.tokenBudget * 0.65));
  const coreCandidates = ranked.filter(
    (r) => r.atom.tier === 'CORE' || r.atom.status === 'DO_NOT_RETRY'
  );
  const nonCoreCandidates = ranked.filter(
    (r) => !(r.atom.tier === 'CORE' || r.atom.status === 'DO_NOT_RETRY')
  );

  for (const item of coreCandidates) {
    if (usedTokens + item.estimated_tokens <= coreBudget || corePinned.length === 0) {
      corePinned.push(item);
      selected.push(item);
      usedTokens += item.estimated_tokens;
    } else {
      overflowArchival.push(item);
    }
  }

  // Phase 2: Fill remaining budget from archival/neighbor candidates
  for (const item of nonCoreCandidates) {
    if (usedTokens + item.estimated_tokens <= options.tokenBudget) {
      selected.push(item);
      usedTokens += item.estimated_tokens;
    } else {
      overflowArchival.push(item);
    }
  }

  // Phase 3: Paginate overflow archival pointers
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
