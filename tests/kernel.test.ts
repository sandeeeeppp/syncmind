import { describe, expect, it } from 'vitest';
import {
  buildReopenAutopsy,
  bumpClock,
  canUseToon,
  compareClocks,
  compileRoleLens,
  createInitialClock,
  decodeToonTable,
  encodeToonTable,
  evaluateConfidenceReceipt,
  evaluateLeaseAcquisition,
  extractAcceptanceCriteria,
  isReopenTransition,
  jaccardSimilarity,
  mergeClocks,
  queryMemoryAt,
  reconcileMemoryBatch,
  redactDeep,
  redactString,
  retrieveWithBm25Rrf,
  sanitizePassport,
  tokenizeText,
  validateCooperativeLease,
  type AgentPassport,
  type IssueMemoryState,
  type MemoryAtom
} from '../src/kernel';

const PASSPORT_CURSOR: AgentPassport = {
  client: 'cursor',
  model: 'claude-3.7-sonnet',
  session_id: 'sess-cursor-1'
};

const PASSPORT_CLAUDE: AgentPassport = {
  client: 'claude-code',
  model: 'claude-opus-4',
  session_id: 'sess-claude-2'
};

function makeEmptyState(overrides: Partial<IssueMemoryState> = {}): IssueMemoryState {
  return {
    schema_version: 1,
    project_key: 'SYNC',
    issue_key: 'SYNC-42',
    issue_summary: 'Harden OAuth2 refresh token rotation',
    issue_status: 'In Progress',
    clock: { J: 2, C: 3, A: 1 },
    lease: null,
    acceptance_criteria: [
      { id: 'AC-1', text: 'Rotate refresh token on every exchange', required: true },
      { id: 'AC-2', text: 'Revoke token family on reuse detection', required: true }
    ],
    confluence_adr_refs: [
      {
        page_id: '9001',
        title: 'ADR-014 OAuth Token Rotation',
        version: 3,
        updated_at: '2026-12-08T10:00:00.000Z',
        content_hash: 'hash-v3',
        linked_issues: ['SYNC-42']
      }
    ],
    neighbors: [
      {
        key: 'SYNC-41',
        type: 'jira_issue',
        relation: 'blocks',
        hop: 1,
        title: 'Session store schema',
        source: 'twg'
      },
      {
        key: '9001',
        type: 'confluence_page',
        relation: 'documented_by',
        hop: 1,
        title: 'ADR-014 OAuth Token Rotation',
        source: 'twg'
      }
    ],
    atoms: [],
    archival_count: 0,
    checkpoints: [],
    evidence: [],
    last_receipt: null,
    shadow_verdicts: [],
    drift_flags: [],
    reopen_autopsies: [],
    processed_event_hashes: [],
    redaction_stats: { total_redactions: 0, last_redacted_types: [] },
    updated_at: '2026-12-08T10:00:00.000Z',
    ...overrides
  };
}

describe('SyncMind Redactor', () => {
  it('redacts Atlassian tokens, JWTs, AWS keys, auth headers, URLs, and kv secrets without mutating input', () => {
    const fakeAtlassian = 'ATATT3x' + 'FfGF0abcd1234567890efghij';
    const fakeJwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'eyJzdWIiOiIxMjM0NTY3ODkwIn0.' + 'abc123def456';
    const fakeSk = 'sk-proj-' + '1234567890abcdef123456';
    const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const raw = {
      note: `Used ${fakeAtlassian} and ${fakeJwt}`,
      nested: [
        'Authorization: Bearer ' + 'my-super-secret-bearer-token',
        'https://alice:' + 's3cr3tPass@example.atlassian.net/rest/api/3',
        `api_key="${fakeSk}"`,
        fakeAws
      ]
    };
    const snapshot = JSON.stringify(raw);
    const res = redactDeep(raw);

    expect(JSON.stringify(raw)).toBe(snapshot);
    expect(res.redactionCount).toBeGreaterThanOrEqual(6);
    expect(res.value.note).toContain('[REDACTED:ATLASSIAN_TOKEN]');
    expect(res.value.note).toContain('[REDACTED:JWT]');
    expect(res.value.nested[0]).toContain('[REDACTED:AUTH_CREDENTIAL]');
    expect(res.value.nested[1]).toContain('https://[REDACTED:USER]:[REDACTED:PASSWORD]@');
    expect(res.value.nested[2]).not.toContain(fakeSk);
    expect(res.value.nested[3]).toContain('[REDACTED:AWS_KEY]');
  });

  it('handles empty strings and PEM blocks safely', () => {
    expect(redactString('').redactionCount).toBe(0);
    const pem =
      '-----BEGIN ' + 'RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END ' + 'RSA PRIVATE KEY-----';
    const res = redactString(pem);
    expect(res.value).toBe('[REDACTED:PEM_PRIVATE_KEY]');
    expect(res.redactedTypes).toContain('PEM_PRIVATE_KEY');
  });
});

describe('3-Component Vector Clocks (J, C, A)', () => {
  it('compares, bumps, and merges clocks accurately', () => {
    const c0 = createInitialClock();
    expect(c0).toEqual({ J: 1, C: 0, A: 0 });

    const c1 = bumpClock(bumpClock(c0, 'C', 4), 'A');
    expect(c1).toEqual({ J: 1, C: 4, A: 1 });

    expect(compareClocks(c1, c1).relation).toBe('EQUAL');
    expect(compareClocks({ J: 1, C: 4, A: 1 }, { J: 2, C: 4, A: 1 }).relation).toBe('STALE_JIRA');
    expect(compareClocks({ J: 2, C: 3, A: 1 }, { J: 2, C: 4, A: 1 }).relation).toBe('STALE_CONFLUENCE');
    expect(compareClocks({ J: 1, C: 4, A: 2 }, { J: 2, C: 4, A: 1 }).relation).toBe('CONCURRENT_DIVERGENCE');
    expect(compareClocks({ J: 2, C: 4, A: 2 }, { J: 2, C: 4, A: 1 }).relation).toBe('AHEAD');

    expect(mergeClocks({ J: 1, C: 5, A: 2 }, { J: 3, C: 2, A: 4 })).toEqual({ J: 3, C: 5, A: 4 });
  });
});

describe('Bi-Temporal Memory & Mem0-Style Deterministic Reconciliation', () => {
  it('performs ADD, NOOP, UPDATE, INVALIDATE and preserves NEGATIVE_KNOWLEDGE across agent switches', () => {
    const t1 = '2026-12-08T10:00:00.000Z';
    const t2 = '2026-12-08T10:05:00.000Z';
    const t3 = '2026-12-08T10:10:00.000Z';
    const t4 = '2026-12-08T10:15:00.000Z';

    // ADD initial contract + negative knowledge
    const r1 = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'CONTRACT',
          symbol: 'auth.refresh.rotate',
          scope: 'src/auth/refresh.ts',
          statement: 'Rotate refresh token on every exchange and store hashed token family'
        },
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'auth.redis.scan',
          scope: 'src/auth/store.ts',
          statement: 'Do not use KEYS * or blocking Lua scan on redis cluster',
          failure_reason: 'Redis cluster CROSSSLOT error under load'
        }
      ],
      PASSPORT_CURSOR,
      { J: 1, C: 1, A: 1 },
      t1,
      'SYNC-42'
    );

    expect(r1.atoms).toHaveLength(2);
    expect(r1.events.map((e) => e.op)).toEqual(['ADD', 'ADD']);
    expect(r1.atoms[1].status).toBe('DO_NOT_RETRY');

    // NOOP on duplicate contract (high Jaccard >= 0.88)
    const r2 = reconcileMemoryBatch(
      r1.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'auth.refresh.rotate',
          scope: 'src/auth/refresh.ts',
          statement: 'Rotate refresh token on every exchange and store hashed token family'
        }
      ],
      PASSPORT_CLAUDE,
      { J: 1, C: 1, A: 2 },
      t2
    );
    expect(r2.events[0].op).toBe('NOOP');
    expect(r2.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);

    // UPDATE on moderate refinement (Jaccard in [0.45, 0.88)) -> bi-temporally supersedes old
    const r3 = reconcileMemoryBatch(
      r2.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'auth.refresh.rotate',
          scope: 'src/auth/refresh.ts',
          statement: 'Rotate refresh token on every exchange and store hashed token family with 30s grace window'
        }
      ],
      PASSPORT_CLAUDE,
      { J: 1, C: 1, A: 3 },
      t3
    );
    expect(r3.events[0].op).toBe('UPDATE');
    expect(r3.atoms.filter((a) => a.status === 'SUPERSEDED')).toHaveLength(1);
    expect(r3.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);

    // Negative knowledge repeated by second agent -> preserved & failure_count incremented
    const r4 = reconcileMemoryBatch(
      r3.atoms,
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'auth.redis.scan',
          scope: 'src/auth/store.ts',
          statement: 'Do not use KEYS * or blocking Lua scan on redis cluster',
          failure_reason: 'Redis cluster CROSSSLOT error under load'
        }
      ],
      PASSPORT_CLAUDE,
      { J: 1, C: 1, A: 4 },
      t4
    );
    const negAtoms = r4.atoms.filter((a) => a.kind === 'NEGATIVE_KNOWLEDGE');
    expect(negAtoms).toHaveLength(1);
    expect(negAtoms[0].status).toBe('DO_NOT_RETRY');
    expect(negAtoms[0].failure_count).toBe(2);

    // Bi-temporal point-in-time query at t2 returns the earlier contract version, not t3 version
    const atT2 = queryMemoryAt(r4.atoms, '2026-12-08T10:06:00.000Z');
    expect(atT2.some((a) => a.statement.includes('30s grace window'))).toBe(false);
    expect(atT2.some((a) => a.symbol === 'auth.refresh.rotate')).toBe(true);
    expect(atT2.some((a) => a.status === 'DO_NOT_RETRY')).toBe(true);
  });

  it('invalidates active atom on explicit_invalidate or divergent replacement', () => {
    const r1 = reconcileMemoryBatch(
      [],
      [{ kind: 'DECISION', symbol: 'db.driver', scope: 'src/db.ts', statement: 'Use pg pool with SSL' }],
      PASSPORT_CURSOR,
      { J: 1, C: 0, A: 1 },
      '2026-12-08T10:00:00.000Z'
    );
    const r2 = reconcileMemoryBatch(
      r1.atoms,
      [{ kind: 'DECISION', symbol: 'db.driver', scope: 'src/db.ts', statement: 'Switch completely to HTTP driverless edge proxy' }],
      PASSPORT_CLAUDE,
      { J: 1, C: 0, A: 2 },
      '2026-12-08T10:02:00.000Z'
    );
    expect(r2.events.map((e) => e.op)).toEqual(['INVALIDATE', 'ADD']);
    expect(r2.atoms.filter((a) => a.status === 'INVALIDATED')).toHaveLength(1);
    expect(r2.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);
  });
});

describe('Cooperative Advisory Leases', () => {
  it('enforces conflict for foreign sessions, renews for same session, and preempts expired leases', () => {
    const t0 = '2026-12-08T10:00:00.000Z';
    const res1 = evaluateLeaseAcquisition(null, 'SYNC-42', PASSPORT_CURSOR, 'Implement rotation', { J: 1, C: 1, A: 1 }, 300, t0);
    expect(res1.status).toBe('ACQUIRED');

    const resConflict = evaluateLeaseAcquisition(
      res1.lease,
      'SYNC-42',
      PASSPORT_CLAUDE,
      'Edit same file',
      { J: 1, C: 1, A: 1 },
      300,
      '2026-12-08T10:01:00.000Z'
    );
    expect(resConflict.status).toBe('CONFLICT');
    expect(resConflict.conflict_holder?.session_id).toBe(PASSPORT_CURSOR.session_id);

    const resRenew = evaluateLeaseAcquisition(
      res1.lease,
      'SYNC-42',
      PASSPORT_CURSOR,
      'Continue rotation',
      { J: 1, C: 1, A: 2 },
      600,
      '2026-12-08T10:02:00.000Z'
    );
    expect(resRenew.status).toBe('RENEWED');

    const resPreempt = evaluateLeaseAcquisition(
      res1.lease,
      'SYNC-42',
      PASSPORT_CLAUDE,
      'Take over after timeout',
      { J: 1, C: 1, A: 2 },
      300,
      '2026-12-08T10:10:00.000Z'
    );
    expect(resPreempt.status).toBe('ACQUIRED');
    expect(resPreempt.preempted_expired).toBe(true);

    expect(validateCooperativeLease(res1.lease, PASSPORT_CLAUDE, 'wrong', '2026-12-08T10:01:00.000Z').valid).toBe(false);
    expect(validateCooperativeLease(res1.lease, PASSPORT_CURSOR, res1.lease.token, '2026-12-08T10:01:00.000Z').valid).toBe(true);
    expect(sanitizePassport({}).client).toBe('unknown-client');
  });
});

describe('Pure-TS BM25 + RRF + Letta Paging & TOON', () => {
  it('ranks primary and 1-2 hop neighbor atoms via BM25+RRF and paginates archival overflow', () => {
    const atoms: MemoryAtom[] = [];
    for (let i = 0; i < 12; i++) {
      const stmt =
        i === 0
          ? 'OAuth2 refresh token rotation family revocation guard'
          : `Archival context note ${i} about auxiliary logging and telemetry metrics`;
      atoms.push({
        id: `a_${i}`,
        kind: i === 0 ? 'CONTRACT' : 'CONTEXT_FACT',
        symbol: `sym.${i}`,
        scope: `src/mod${i}.ts`,
        normalized_key: `sym.${i}::src/mod${i}.ts`,
        statement: stmt,
        tokens: tokenizeText(stmt),
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: 'ACTIVE',
        tier: i === 0 ? 'CORE' : 'ARCHIVAL',
        passport: PASSPORT_CURSOR,
        clock: { J: 1, C: 1, A: 1 },
        hop_distance: i < 4 ? 0 : i < 8 ? 1 : 2
      });
    }

    const page1 = retrieveWithBm25Rrf(atoms, {
      query: 'oauth2 refresh token rotation',
      tokenBudget: 80,
      page: 1,
      pageSize: 3
    });
    expect(page1.core_pinned[0].atom.id).toBe('a_0');
    expect(page1.archival_pointers).toHaveLength(3);
    expect(page1.has_more).toBe(true);

    const page2 = retrieveWithBm25Rrf(atoms, {
      query: 'oauth2 refresh token rotation',
      tokenBudget: 80,
      page: 2,
      pageSize: 3
    });
    expect(page2.archival_pointers).toHaveLength(3);
    expect(page2.archival_pointers[0].id).not.toBe(page1.archival_pointers[0].id);
  });

  it('applies TOON only to uniform arrays with >= 2 rows and round-trips cleanly', () => {
    expect(canUseToon([{ a: 1 }])).toBe(false);
    expect(canUseToon([{ a: 1, b: 'x' }, { a: 2 }])).toBe(false);
    expect(canUseToon([{ a: { nested: true } }, { a: { nested: false } }])).toBe(false);

    const rows = [
      { symbol: 'auth.scan', scope: 'src/a.ts', reason: 'CROSSSLOT, error "fatal"', failures: 2, active: true },
      { symbol: 'db.lock', scope: 'src/b.ts', reason: 'Deadlock on\nline 2', failures: 1, active: false }
    ];
    expect(canUseToon(rows)).toBe(true);
    const encoded = encodeToonTable('dead_ends', rows)!;
    expect(encoded).toContain('dead_ends[2]{symbol,scope,reason,failures,active}:');
    const decoded = decodeToonTable(encoded);
    expect(decoded?.name).toBe('dead_ends');
    expect(decoded?.rows).toEqual(rows);
  });

  it('compiles role-budgeted lenses in both json and toon formats while redacting secrets', () => {
    const state = makeEmptyState();
    const fakeLensSecret = 'ATATT3x' + 'SecretTokenValue1234567890';
    const rec = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 's1',
          scope: 'f1.ts',
          statement: `Failed with ${fakeLensSecret}`,
          failure_reason: 'Timeout'
        },
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 's2',
          scope: 'f2.ts',
          statement: 'Failed on CORS preflight',
          failure_reason: 'CORS'
        }
      ],
      PASSPORT_CURSOR,
      state.clock
    );
    state.atoms = rec.atoms;

    const lensToon = compileRoleLens(state, { role: 'implementer', format: 'toon' });
    expect(lensToon.format).toBe('toon');
    expect(lensToon.toon_blocks?.do_not_retry).toBeDefined();
    expect(JSON.stringify(lensToon)).not.toContain(fakeLensSecret);

    const lensHandoff = compileRoleLens(state, { role: 'model_handoff', format: 'json' });
    expect(lensHandoff.role).toBe('model_handoff');
    expect(lensHandoff.estimated_tokens).toBeLessThanOrEqual(lensHandoff.token_budget);
  });
});

describe('AC-to-Evidence Contracts & 3-Lane Reopen Autopsy', () => {
  it('extracts ACs from plain text and ADF and computes PASS | DRIFT | BLOCKED receipts', () => {
    const acs = extractAcceptanceCriteria(
      '- AC-1: Rotate refresh token on every call\n- AC-2: Revoke entire family on reuse'
    );
    expect(acs).toHaveLength(2);
    expect(acs[0].id).toBe('AC-1');

    const adfAcs = extractAcceptanceCriteria({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'AC-1: Enforce zero external egress' }] }
      ]
    });
    expect(adfAcs).toHaveLength(1);

    const state = makeEmptyState({
      evidence: [
        { ac_id: 'AC-1', claim: 'Rotated', artifact_ref: 'tests/auth.test.ts#L10', test_result: 'PASS', confidence: 0.95 },
        { ac_id: 'AC-2', claim: 'Revoked', artifact_ref: 'tests/auth.test.ts#L30', test_result: 'PASS', confidence: 0.92 }
      ]
    });

    const passReceipt = evaluateConfidenceReceipt(state, {
      observedClock: state.clock,
      auditor: PASSPORT_CLAUDE
    });
    expect(passReceipt.verdict).toBe('PASS');
    expect(passReceipt.coverage_score).toBe(100);

    const driftReceipt = evaluateConfidenceReceipt(state, {
      observedClock: { J: 1, C: 3, A: 1 }, // Stale J
      auditor: PASSPORT_CLAUDE
    });
    expect(driftReceipt.verdict).toBe('DRIFT');
    expect(driftReceipt.stale_dimensions).toContain('J');

    const blockedState = makeEmptyState({
      evidence: [
        { ac_id: 'AC-1', claim: 'Failed test', artifact_ref: 'ci/run-9', test_result: 'FAIL', confidence: 0.2 }
      ]
    });
    const blockedReceipt = evaluateConfidenceReceipt(blockedState, { auditor: PASSPORT_CLAUDE });
    expect(blockedReceipt.verdict).toBe('BLOCKED');
    expect(blockedReceipt.failed_acs).toContain('AC-1');
  });

  it('generates 3-Lane Reopen Autopsy on Done -> In Progress transition', () => {
    expect(isReopenTransition('Done', 'In Progress')).toBe(true);
    expect(isReopenTransition('To Do', 'In Progress')).toBe(false);

    const state = makeEmptyState({
      clock: { J: 4, C: 5, A: 3 },
      checkpoints: [
        {
          checkpoint_id: 'cp-1',
          summary: 'Started',
          files_touched: ['a.ts'],
          next_step: 'Test',
          passport: PASSPORT_CURSOR,
          clock: { J: 2, C: 3, A: 1 },
          reconciliations: [],
          created_at: '2026-12-08T09:00:00.000Z'
        },
        {
          checkpoint_id: 'cp-2',
          summary: 'Finished',
          files_touched: ['a.ts'],
          next_step: 'Close',
          passport: PASSPORT_CLAUDE,
          clock: { J: 2, C: 3, A: 2 },
          reconciliations: [],
          created_at: '2026-12-08T09:30:00.000Z'
        }
      ],
      drift_flags: [
        {
          id: 'df-1',
          reason: 'Confluence ADR-014 updated to v5',
          severity: 'HIGH',
          flagged_by: PASSPORT_CLAUDE,
          clock: { J: 4, C: 5, A: 3 },
          created_at: '2026-12-08T09:45:00.000Z'
        }
      ]
    });

    const autopsy = buildReopenAutopsy(state, 'Done', 'Reopened');
    expect(autopsy.lanes).toHaveLength(3);
    expect(autopsy.lanes[0].severity).toBe('HIGH');
    expect(autopsy.lanes[1].severity).toBe('MEDIUM');
    expect(autopsy.lanes[2].severity).toBe('HIGH');
    expect(autopsy.recommended_actions.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Jaccard & Tokenization edge cases', () => {
  it('handles empty inputs deterministically', () => {
    expect(tokenizeText('')).toEqual([]);
    expect(jaccardSimilarity([], [])).toBe(1);
    expect(jaccardSimilarity(['a'], [])).toBe(0);
  });
});
