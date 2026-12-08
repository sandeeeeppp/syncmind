import type { VectorClock } from './types';

export type ClockDimension = 'J' | 'C' | 'A';

export type ClockRelation =
  | 'EQUAL'
  | 'AHEAD'
  | 'STALE_JIRA'
  | 'STALE_CONFLUENCE'
  | 'STALE_AGENT'
  | 'CONCURRENT_DIVERGENCE';

export interface ClockComparison {
  relation: ClockRelation;
  stale_dimensions: ClockDimension[];
  ahead_dimensions: ClockDimension[];
  is_stale_on_truth: boolean;
  delta: VectorClock;
}

export function createInitialClock(): VectorClock {
  return { J: 1, C: 0, A: 0 };
}

export function normalizeClock(clock?: Partial<VectorClock> | null): VectorClock {
  return {
    J: Math.max(0, Math.floor(Number(clock?.J ?? 0) || 0)),
    C: Math.max(0, Math.floor(Number(clock?.C ?? 0) || 0)),
    A: Math.max(0, Math.floor(Number(clock?.A ?? 0) || 0))
  };
}

export function bumpClock(clock: VectorClock, dimension: ClockDimension, setVersion?: number): VectorClock {
  const base = normalizeClock(clock);
  if (dimension === 'C' && typeof setVersion === 'number' && Number.isFinite(setVersion)) {
    return {
      ...base,
      C: Math.max(base.C, Math.floor(setVersion))
    };
  }
  return {
    ...base,
    [dimension]: base[dimension] + 1
  };
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
  const na = normalizeClock(a);
  const nb = normalizeClock(b);
  return {
    J: Math.max(na.J, nb.J),
    C: Math.max(na.C, nb.C),
    A: Math.max(na.A, nb.A)
  };
}

/**
 * Compares a client/observed VectorClock against the authoritative server VectorClock.
 * Truth dimensions are J (Jira AC/status) and C (Confluence ADR).
 */
export function compareClocks(observed: VectorClock, authoritative: VectorClock): ClockComparison {
  const obs = normalizeClock(observed);
  const auth = normalizeClock(authoritative);

  const stale: ClockDimension[] = [];
  const ahead: ClockDimension[] = [];

  (['J', 'C', 'A'] as const).forEach((dim) => {
    if (obs[dim] < auth[dim]) stale.push(dim);
    else if (obs[dim] > auth[dim]) ahead.push(dim);
  });

  const delta: VectorClock = {
    J: auth.J - obs.J,
    C: auth.C - obs.C,
    A: auth.A - obs.A
  };

  let relation: ClockRelation = 'EQUAL';
  if (stale.length === 0 && ahead.length === 0) {
    relation = 'EQUAL';
  } else if (stale.length === 0 && ahead.length > 0) {
    relation = 'AHEAD';
  } else if (stale.length > 0 && ahead.length > 0) {
    relation = 'CONCURRENT_DIVERGENCE';
  } else if (stale.includes('J') && stale.includes('C')) {
    relation = 'CONCURRENT_DIVERGENCE';
  } else if (stale.includes('J')) {
    relation = 'STALE_JIRA';
  } else if (stale.includes('C')) {
    relation = 'STALE_CONFLUENCE';
  } else {
    relation = 'STALE_AGENT';
  }

  return {
    relation,
    stale_dimensions: stale,
    ahead_dimensions: ahead,
    is_stale_on_truth: stale.includes('J') || stale.includes('C'),
    delta
  };
}

export function formatClock(clock: VectorClock): string {
  const c = normalizeClock(clock);
  return `(J:${c.J}, C:${c.C}, A:${c.A})`;
}
