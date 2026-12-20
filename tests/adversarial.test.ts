import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const kvsSim = vi.hoisted(() => {
  const kvMap = new Map<string, string>();
  const getDelay = { ms: 4 };
  let onGet: ((key: string) => Promise<void> | void) | null = null;
  let setErrorOnce: Error | null = null;
  return {
    kvMap,
    getDelay,
    setOnGet(fn: ((key: string) => Promise<void> | void) | null) {
      onGet = fn;
    },
    setNextSetError(err: Error | null) {
      setErrorOnce = err;
    },
    consumeSetError() {
      const e = setErrorOnce;
      setErrorOnce = null;
      return e;
    },
    reset() {
      kvMap.clear();
      getDelay.ms = 4;
      onGet = null;
      setErrorOnce = null;
    },
    async triggerOnGet(key: string) {
      if (onGet) {
        await onGet(key);
      }
    }
  };
});

vi.mock('@forge/kvs', () => ({
  kvs: {
    async get<T>(key: string): Promise<T | undefined> {
      await kvsSim.triggerOnGet(key);
      if (kvsSim.getDelay.ms > 0) {
        await new Promise((r) => setTimeout(r, kvsSim.getDelay.ms));
      }
      const raw = kvsSim.kvMap.get(key);
      return raw === undefined ? undefined : (JSON.parse(raw) as T);
    },
    async set(key: string, value: unknown, options?: { keyPolicy?: string }) {
      const injected = kvsSim.consumeSetError();
      if (injected) {
        throw injected;
      }
      // Atomic check-and-insert for FAIL_IF_EXISTS before any await!
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && kvsSim.kvMap.has(key)) {
        const err = new Error('Key already exists') as Error & {
          code?: string;
          responseDetails?: { status?: number };
        };
        err.code = 'KEY_ALREADY_EXISTS';
        err.responseDetails = { status: 409 };
        throw err;
      }
      kvsSim.kvMap.set(key, JSON.stringify(value));
    },
    async delete(key: string) {
      kvsSim.kvMap.delete(key);
    },
    query: vi.fn(),
    transact() {
      const ops: Array<{ key: string; value: unknown }> = [];
      return {
        set(key: string, value: unknown) {
          ops.push({ key, value });
          return this;
        },
        async execute() {
          for (const op of ops) {
            kvsSim.kvMap.set(op.key, JSON.stringify(op.value));
          }
        }
      };
    }
  },
  WhereConditions: {
    beginsWith: (p: string) => ({ beginsWith: p })
  }
}));

import {
  acquireLeaseAction,
  checkpointAction,
  InvalidPayloadError,
  preflightAction,
  resolveLoopAction,
  submitEvidenceAction
} from '../src/handlers/actions';
import type {
  AtlassianClient,
  ConfluencePropertyReadResult,
  ConfluenceSyncResult,
  JiraHydrationResult
} from '../src/integrations/atlassian';
import {
  analyzePolarity,
  compileRoleLens,
  detectNeighborCollisions,
  detectPolarityConflict,
  evaluateLeaseAcquisition,
  reconcileMemoryBatch,
  retrieveWithBm25Rrf,
  tokenizeText,
  validateCooperativeLease,
  type AgentPassport,
  type IssueMemoryState,
  type MemoryAtom
} from '../src/kernel';
import { buildConfidenceReceiptAdf, SyncMindService } from '../src/service/syncmind-service';
import {
  formatNeighborNodeLabel,
  formatNeighborNodeTooltip,
  getControlPlaneClarityBanner
} from '../static/syncmind-ui/src/utils/clarity';
import {
  createBlankIssueState,
  ForgeKvsStore,
  MAX_KVS_VALUE_BYTES,
  MemoryKvsStore,
  OptimisticLockError,
  SOFT_KVS_VALUE_BYTES,
  SyncMindRepository,
  type KeyValueStore
} from '../src/storage/kvs-store';

const PASSPORT_A: AgentPassport = {
  client: 'cursor',
  model: 'claude-3.7-sonnet',
  session_id: 'sess-alpha'
};

const PASSPORT_B: AgentPassport = {
  client: 'claude-code',
  model: 'claude-opus-4',
  session_id: 'sess-beta'
};

class AdversarialAtlassianClient implements AtlassianClient {
  public acTexts = ['AC-1: Enforce strict lease checks', 'AC-2: Preserve DO_NOT_RETRY guardrails'];
  public hydrateCalls = 0;

  async assertUserPermission(): Promise<void> {}
  async hasUserPermission(): Promise<boolean> {
    return true;
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    this.hydrateCalls += 1;
    return {
      issue_key: issueKey,
      summary: 'Adversarial hardening ticket',
      status: 'In Progress',
      acceptance_criteria: this.acTexts.map((t, i) => ({
        id: `AC-${i + 1}`,
        text: t.replace(/^AC-\d+:\s*/i, ''),
        required: true
      })),
      neighbors: [],
      confluence_page_ids: [],
      twg_used: false
    };
  }

  async syncConfluenceSpecMetaProperty(meta: { page_id: string }): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: meta.page_id };
  }
  async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId };
  }
  async readConfluencePageProperty<T = unknown>(pageId: string): Promise<ConfluencePropertyReadResult<T>> {
    return { installed: false, degraded: true, page_id: pageId };
  }
  async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId };
  }
}

describe('Adversarial 1: Polarity-blind merging & contradiction detection', () => {
  it('flags CONFLICT on opposite-polarity statements on same (scope, symbol, kind) without overwriting or merging', () => {
    const r1 = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'DECISION',
          symbol: 'redis.sessions',
          scope: 'src/session.ts',
          statement: 'Use Redis cluster for sessions'
        }
      ],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 },
      '2026-12-08T10:00:00.000Z',
      'SYNC-1'
    );
    expect(r1.events[0].op).toBe('ADD');
    const originalId = r1.atoms[0].id;

    // Previously Jaccard stripped 'not' and scored >= 0.75 (UPDATE or NOOP!)
    const r2 = reconcileMemoryBatch(
      r1.atoms,
      [
        {
          kind: 'DECISION',
          symbol: 'redis.sessions',
          scope: 'src/session.ts',
          statement: 'Do NOT use Redis cluster for sessions'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 },
      '2026-12-08T10:05:00.000Z',
      'SYNC-1'
    );

    expect(r2.events).toHaveLength(1);
    expect(r2.events[0].op).toBe('CONFLICT');
    expect(r2.events[0].target_id).toBe(originalId);

    // Original atom MUST remain ACTIVE and un-overwritten!
    const orig = r2.atoms.find((a) => a.id === originalId)!;
    expect(orig.status).toBe('ACTIVE');
    expect(orig.invalid_at).toBeNull();
    expect(r2.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(2);
    expect(r2.atoms.find((a) => a.conflicts_with_id === originalId)).toBeDefined();

    // Explicit resolution via supersedes_id cleans up the conflict deterministically
    const r3 = reconcileMemoryBatch(
      r2.atoms,
      [
        {
          kind: 'DECISION',
          symbol: 'redis.sessions',
          scope: 'src/session.ts',
          statement: 'Do NOT use Redis cluster for sessions; use Postgres advisory store',
          supersedes_id: originalId
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 3 },
      '2026-12-08T10:10:00.000Z',
      'SYNC-1'
    );
    expect(r3.events[0].op).toBe('UPDATE');
    expect(r3.atoms.find((a) => a.id === originalId)?.status).toBe('SUPERSEDED');
  });

  it('detects contractions, antonym directives, NEGATIVE_KNOWLEDGE conflicts, and sibling polarity divergence', () => {
    expect(detectPolarityConflict('Use Redis cluster for sessions', "Don't use Redis cluster for sessions").conflict).toBe(true);
    expect(detectPolarityConflict('Enable TLS verification for Redis', 'Disable TLS verification for Redis').conflict).toBe(true);
    expect(detectPolarityConflict('Always require PKCE for OAuth', 'Never require PKCE for OAuth').conflict).toBe(true);
    expect(detectPolarityConflict('Use synchronous commits on ledger', 'Use asynchronous commits on ledger').conflict).toBe(true);
    expect(detectPolarityConflict('Do not use Redis cluster', 'Never use Redis cluster for sessions').conflict).toBe(false);
    expect(detectPolarityConflict('Do not enable TLS verification', 'Disable TLS verification').conflict).toBe(false);
    expect(detectPolarityConflict('Do not use synchronous commits', 'Use asynchronous commits').conflict).toBe(false);

    // NEGATIVE_KNOWLEDGE must also flag CONFLICT rather than merging opposite polarity into failure_count
    const neg1 = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Do not run KEYS * on Redis cluster',
          failure_reason: 'CROSSSLOT failure'
        }
      ],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 }
    );
    const neg2 = reconcileMemoryBatch(
      neg1.atoms,
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Always run KEYS * on Redis cluster',
          failure_reason: 'Contradictory'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(neg2.events[0].op).toBe('CONFLICT');
    expect(neg1.atoms[0].failure_count).toBe(1);

    // Cannot silently overwrite DO_NOT_RETRY even via supersedes_id from non-negative atom
    const overwriteAttempt = reconcileMemoryBatch(
      neg1.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Allow KEYS * on Redis cluster',
          supersedes_id: neg1.atoms[0].id
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 3 }
    );
    expect(overwriteAttempt.events[0].op).toBe('CONFLICT');
    expect(overwriteAttempt.atoms.find((a) => a.id === neg1.atoms[0].id)?.status).toBe('DO_NOT_RETRY');

    // Sibling collision detector catches high-Jaccard opposite polarity
    const localState: IssueMemoryState = {
      ...createBlankIssueState('SYNC-10'),
      atoms: rAtom('SYNC-10', 'Use Redis cluster for sessions')
    };
    const siblingState: IssueMemoryState = {
      ...createBlankIssueState('SYNC-11'),
      atoms: rAtom('SYNC-11', 'Do NOT use Redis cluster for sessions')
    };
    const cols = detectNeighborCollisions(localState, [{ state: siblingState, hop: 1 }]);
    expect(cols.some((c) => c.kind === 'CONTRACT_DIVERGENCE')).toBe(true);
  });

  it('raises HIGH drift flag in service.checkpoint when polarity conflict occurs', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await svc.acquireLease({ issueKey: 'SYNC-1', intent: 'Test conflict', passport: PASSPORT_A });
    await svc.checkpoint({
      issueKey: 'SYNC-1',
      summary: 'Assert Redis cluster',
      filesTouched: ['src/session.ts'],
      nextStep: 'Verify',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [
        { kind: 'CONTRACT', symbol: 'redis.sessions', scope: 'src/session.ts', statement: 'Use Redis cluster for sessions' }
      ]
    });

    const cp2 = await svc.checkpoint({
      issueKey: 'SYNC-1',
      summary: 'Contradict Redis cluster',
      filesTouched: ['src/session.ts'],
      nextStep: 'Resolve',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [
        { kind: 'CONTRACT', symbol: 'redis.sessions', scope: 'src/session.ts', statement: 'Do NOT use Redis cluster for sessions' }
      ]
    });

    expect(cp2.status).toBe('CHECKPOINT_RECORDED');
    if (cp2.status === 'CHECKPOINT_RECORDED') {
      expect(cp2.reconciliations[0].op).toBe('CONFLICT');
    }
    const saved = await repo.getIssueState('SYNC-1');
    expect(saved?.drift_flags.some((f) => f.severity === 'HIGH' && !f.resolved)).toBe(true);
  });
});

function rAtom(issueKey: string, statement: string): MemoryAtom[] {
  return reconcileMemoryBatch(
    [],
    [{ kind: 'CONTRACT', symbol: 'redis.sessions', scope: 'src/session.ts', statement }],
    PASSPORT_A,
    { J: 1, C: 0, A: 1 },
    '2026-12-08T10:00:00.000Z',
    issueKey
  ).atoms;
}

describe('Adversarial 2: Strict lease-token validation & hijack prevention', () => {
  it('blocks wrong-session token hijack, missing token, unleased writes, and expired lease tokens', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    // 1. Unleased issue mutation is rejected
    const unleased = await svc.checkpoint({
      issueKey: 'SYNC-2',
      summary: 'Bypass lease',
      nextStep: 'Done',
      passport: PASSPORT_A
    });
    expect(unleased.status).toBe('LEASE_CONFLICT');

    // 2. Forged token on unleased issue is rejected
    const forgedUnleased = await svc.checkpoint({
      issueKey: 'SYNC-2',
      summary: 'Forged token',
      nextStep: 'Done',
      leaseToken: 'lease_SYNC-2_fake',
      passport: PASSPORT_A
    });
    expect(forgedUnleased.status).toBe('LEASE_CONFLICT');

    // Acquire real lease for PASSPORT_A
    const acquired = await svc.acquireLease({
      issueKey: 'SYNC-2',
      intent: 'Legit work',
      ttlSeconds: 300,
      passport: PASSPORT_A
    });
    expect(acquired.status).toBe('ACQUIRED');
    const realToken = acquired.lease.token;

    // 3. Preflight and rival acquireLease CONFLICT must NOT leak real lease.token
    const pre = await svc.preflight({ issueKey: 'SYNC-2', hydrateRemote: false, passport: PASSPORT_B });
    expect(pre.state.lease?.token).toBe('[REDACTED]');
    expect(pre.compiled_lens.lease?.token).toBe('[REDACTED]');

    const conflictAcquire = await svc.acquireLease({
      issueKey: 'SYNC-2',
      intent: 'Steal',
      passport: PASSPORT_B
    });
    expect(conflictAcquire.status).toBe('CONFLICT');
    expect(conflictAcquire.lease.token).toBe('[REDACTED]');

    // 4. Wrong session presenting stolen realToken MUST be rejected!
    const hijackCp = await svc.checkpoint({
      issueKey: 'SYNC-2',
      summary: 'Hijack attempt',
      nextStep: 'Hijacked',
      leaseToken: realToken,
      passport: PASSPORT_B
    });
    expect(hijackCp.status).toBe('LEASE_CONFLICT');

    const hijackEv = await svc.submitEvidence({
      issueKey: 'SYNC-2',
      evidence: [{ ac_id: 'AC-1', claim: 'Hijacked', artifact_ref: 'x' }],
      leaseToken: realToken,
      passport: PASSPORT_B
    });
    expect(hijackEv.status).toBe('LEASE_CONFLICT');

    const hijackResolve = await svc.resolveLoop({
      issueKey: 'SYNC-2',
      resolutionSummary: 'Hijacked close',
      leaseToken: realToken,
      passport: PASSPORT_B
    });
    expect(hijackResolve.status).toBe('LEASE_CONFLICT');

    // 5. Same session omitting leaseToken MUST also be rejected!
    const omittedToken = await svc.checkpoint({
      issueKey: 'SYNC-2',
      summary: 'Missing token',
      nextStep: 'Oops',
      passport: PASSPORT_A
    });
    expect(omittedToken.status).toBe('LEASE_CONFLICT');

    // 6. Expired lease (with OR without token) MUST be rejected by validateCooperativeLease & service
    const t0 = '2026-12-08T10:00:00.000Z';
    const expRes = evaluateLeaseAcquisition(null, 'SYNC-2', PASSPORT_A, 'Work', { J: 1, C: 0, A: 0 }, 30, t0);
    const tAfterExpiry = '2026-12-08T10:01:00.000Z';
    expect(validateCooperativeLease(expRes.lease, PASSPORT_A, expRes.lease.token, tAfterExpiry).valid).toBe(false);
    expect(validateCooperativeLease(expRes.lease, PASSPORT_A, undefined, tAfterExpiry).valid).toBe(false);

    // Expire stored lease directly and verify checkpoint rejects it
    const state = (await repo.getIssueState('SYNC-2'))!;
    await repo.saveIssueState({
      ...state,
      lease: { ...state.lease!, expires_at: '2020-01-01T00:00:00.000Z' }
    });
    const expiredCp = await svc.checkpoint({
      issueKey: 'SYNC-2',
      summary: 'Post-expiry checkpoint',
      nextStep: 'Fail',
      leaseToken: realToken,
      passport: PASSPORT_A
    });
    expect(expiredCp.status).toBe('LEASE_CONFLICT');
  });
});

describe('Adversarial 3: Malformed / partially stringified JSON payloads from sloppy MCP clients', () => {
  it('recovers sloppy double-stringified, fenced, trailing-comma, single-object, and string-boolean MCP payloads cleanly', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const client = new AdversarialAtlassianClient();
    const svc = new SyncMindService(repo, client);

    const lease = await acquireLeaseAction(
      { issueKey: 'SYNC-3', intent: 'Sloppy MCP test', ttlSeconds: '900', client: 'cursor', model: 'm', sessionId: 's-sloppy' },
      {},
      svc
    );
    const token = lease.lease.token;

    // Double-stringified atomsJson + markdown code fence + trailing comma in filesTouchedJson + string clock
    const doubleAtoms = JSON.stringify(
      JSON.stringify([
        {
          kind: 'CONTRACT',
          symbol: 'auth.pkce',
          scope: 'src/oauth.ts',
          statement: 'Require S256 PKCE on all authorization code exchanges'
        }
      ])
    );

    const cp1 = await checkpointAction(
      {
        issueKey: 'SYNC-3',
        summary: 'Sloppy double-encoded checkpoint',
        nextStep: 'Submit evidence',
        filesTouchedJson: '```json\n["src/oauth.ts", "src/callback.ts",]\n```',
        atomsJson: doubleAtoms,
        observedClockJson: '{"J":"1","C":0}',
        leaseToken: token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-sloppy'
      },
      {},
      svc
    );
    expect(cp1.status).toBe('CHECKPOINT_RECORDED');

    // Single object in atomsJson + array containing stringified element in atoms + comma-separated files
    const cp2 = await checkpointAction(
      {
        issueKey: 'SYNC-3',
        summary: 'Single object + mixed stringified elements',
        nextStep: 'Evidence next',
        filesTouched: 'src/oauth.ts, tests/oauth.test.ts',
        atoms: [
          JSON.stringify({
            kind: 'NEGATIVE_KNOWLEDGE',
            symbol: 'auth.plain',
            scope: 'src/oauth.ts',
            statement: 'Do not accept plain code_challenge_method',
            failure_reason: 'Downgrade risk'
          })
        ],
        leaseToken: token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-sloppy'
      },
      {},
      svc
    );
    expect(cp2.status).toBe('CHECKPOINT_RECORDED');

    // Single object evidence + string confidence + hydrateRemote="false"
    const ev = await submitEvidenceAction(
      {
        issueKey: 'SYNC-3',
        evidenceJson: JSON.stringify({
          ac_id: 'ac-1',
          claim: 'PKCE verified',
          artifact_ref: 'tests/oauth.test.ts#L10',
          test_result: 'pass',
          confidence: '0.94'
        }),
        leaseToken: token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-sloppy'
      },
      {},
      svc
    );
    expect(ev.status).toBe('EVIDENCE_RECORDED');

    // String boolean releaseLease="false" must NOT release lease!
    const resKeep = await resolveLoopAction(
      {
        issueKey: 'SYNC-3',
        resolutionSummary: 'Partial handoff keep lease',
        outcome: 'HANDOFF',
        releaseLease: 'false',
        leaseToken: token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-sloppy'
      },
      {},
      svc
    );
    expect(resKeep.status).toBe('LOOP_RESOLVED');
    if (resKeep.status === 'LOOP_RESOLVED') {
      expect(resKeep.lease_released).toBe(false);
    }
    expect((await repo.getIssueState('SYNC-3'))?.lease?.token).toBe(token);

    // hydrateRemote="false" skips network hydration
    const callsBefore = client.hydrateCalls;
    await preflightAction({ issueKey: 'SYNC-3', hydrateRemote: 'false' }, {}, svc);
    expect(client.hydrateCalls).toBe(callsBefore);
  });

  it('rejects genuinely corrupt unparseable JSON cleanly with InvalidPayloadError without crashing or mutating KVS', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await acquireLeaseAction(
      { issueKey: 'SYNC-4', intent: 'Corrupt payload guard', client: 'cursor', model: 'm', sessionId: 's-4' },
      {},
      svc
    );

    await expect(
      checkpointAction(
        {
          issueKey: 'SYNC-4',
          summary: 'Corrupt atoms',
          nextStep: 'Fail cleanly',
          atomsJson: '[{"kind":"CONTRACT", truncated',
          leaseToken: lease.lease.token,
          client: 'cursor',
          model: 'm',
          sessionId: 's-4'
        },
        {},
        svc
      )
    ).rejects.toBeInstanceOf(InvalidPayloadError);

    await expect(
      submitEvidenceAction(
        {
          issueKey: 'SYNC-4',
          evidenceJson: '{not valid json',
          leaseToken: lease.lease.token,
          client: 'cursor',
          model: 'm',
          sessionId: 's-4'
        },
        {},
        svc
      )
    ).rejects.toBeInstanceOf(InvalidPayloadError);

    await expect(
      checkpointAction(
        {
          issueKey: 'SYNC-4',
          summary: 'Bad clock',
          nextStep: 'Fail cleanly',
          observedClockJson: '{"J":"NaN-text"}',
          leaseToken: lease.lease.token,
          client: 'cursor',
          model: 'm',
          sessionId: 's-4'
        },
        {},
        svc
      )
    ).rejects.toBeInstanceOf(InvalidPayloadError);

    // State clock.A must still be 0 (no partial/corrupt mutation!)
    expect((await repo.getIssueState('SYNC-4'))?.clock.A).toBe(0);
  });
});

describe('Adversarial 4: Strict Tier-1 priority packing & budget compaction', () => {
  it('strictly packs Tier 1 DO_NOT_RETRY -> Tier 2 filesTouched -> Tier 3 open loops/decisions -> Tier 4 archival within tokenBudget', () => {
    const baseState = createBlankIssueState('SYNC-5', 'Tight compaction test');
    baseState.checkpoints = [
      {
        checkpoint_id: 'cp_SYNC-5_a1',
        summary: 'Working on src/auth/refresh.ts',
        files_touched: ['src/auth/refresh.ts'],
        next_step: 'Add reuse family revocation',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        reconciliations: [],
        created_at: '2026-12-08T10:00:00.000Z'
      }
    ];

    const atoms: MemoryAtom[] = [];
    // 2 Tier-1 DO_NOT_RETRY entries (intentionally unrelated to query!)
    atoms.push({
      id: 'dnr_1',
      kind: 'NEGATIVE_KNOWLEDGE',
      symbol: 'legacy.cron',
      scope: 'src/cron.ts',
      normalized_key: 'legacy.cron::src/cron.ts',
      statement: 'Do not run unindexed full table scan on cron worker',
      tokens: tokenizeText('legacy cron unindexed full table scan'),
      valid_at: '2026-12-08T09:00:00.000Z',
      invalid_at: null,
      ingested_at: '2026-12-08T09:00:00.000Z',
      status: 'DO_NOT_RETRY',
      tier: 'CORE',
      passport: PASSPORT_A,
      clock: { J: 1, C: 0, A: 1 },
      failure_reason: 'OOM crash on worker',
      failure_count: 2,
      hop_distance: 0
    });
    // 1 Tier-2 active contract matching filesTouched ('src/auth/refresh.ts')
    atoms.push({
      id: 't2_contract',
      kind: 'CONTRACT',
      symbol: 'auth.refresh.rotate',
      scope: 'src/auth/refresh.ts',
      normalized_key: 'auth.refresh.rotate::src/auth/refresh.ts',
      statement: 'Rotate refresh token atomically on every exchange',
      tokens: tokenizeText('rotate refresh token atomically exchange'),
      valid_at: '2026-12-08T09:10:00.000Z',
      invalid_at: null,
      ingested_at: '2026-12-08T09:10:00.000Z',
      status: 'ACTIVE',
      tier: 'CORE',
      passport: PASSPORT_A,
      clock: { J: 1, C: 0, A: 1 },
      hop_distance: 0
    });
    // 1 Tier-3 active decision (different file)
    atoms.push({
      id: 't3_decision',
      kind: 'DECISION',
      symbol: 'metrics.prefix',
      scope: 'src/metrics.ts',
      normalized_key: 'metrics.prefix::src/metrics.ts',
      statement: 'Emit auth metrics under syncmind.auth namespace',
      tokens: tokenizeText('emit auth metrics namespace'),
      valid_at: '2026-12-08T09:20:00.000Z',
      invalid_at: null,
      ingested_at: '2026-12-08T09:20:00.000Z',
      status: 'ACTIVE',
      tier: 'CORE',
      passport: PASSPORT_A,
      clock: { J: 1, C: 0, A: 1 },
      hop_distance: 0
    });
    // 15 Tier-4 archival atoms heavily matching the query keywords!
    for (let i = 0; i < 15; i++) {
      atoms.push({
        id: `t4_arch_${i}`,
        kind: 'CONTEXT_FACT',
        symbol: `arch.${i}`,
        scope: `src/other/file${i}.ts`,
        normalized_key: `arch.${i}::src/other/file${i}.ts`,
        statement: `Archival OAuth refresh rotation telemetry note ${i} with detailed trace context`,
        tokens: tokenizeText('archival oauth refresh rotation telemetry note detailed trace context'),
        valid_at: '2026-12-08T09:30:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T09:30:00.000Z',
        status: 'ACTIVE',
        tier: 'ARCHIVAL',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        hop_distance: 0
      });
    }
    baseState.atoms = atoms;

    // 1. Retrieval check with tight budget
    const ret = retrieveWithBm25Rrf(atoms, {
      query: 'oauth refresh rotation telemetry',
      tokenBudget: 75,
      filesTouched: ['src/auth/refresh.ts']
    });
    expect(ret.used_tokens).toBeLessThanOrEqual(75);
    expect(ret.selected[0].atom.id).toBe('dnr_1');
    expect(ret.selected.some((r) => r.atom.id === 't2_contract')).toBe(true);
    expect(ret.selected.filter((r) => r.priority_tier === 4).length).toBeLessThan(15);

    // 2. Full lens check with tight 260-token budget
    const lens = compileRoleLens(baseState, {
      role: 'implementer',
      format: 'json',
      query: 'oauth refresh rotation telemetry',
      tokenBudget: 260,
      filesTouched: ['src/auth/refresh.ts']
    });
    expect(lens.estimated_tokens).toBeLessThanOrEqual(260);
    const guardrails = lens.sections.do_not_retry_guardrails as Array<{ symbol: string }>;
    expect(guardrails).toHaveLength(1);
    expect(guardrails[0].symbol).toBe('legacy.cron');
    const contracts = lens.sections.active_contracts as Array<{ id: string }>;
    expect(contracts.some((c) => c.id === 't2_contract')).toBe(true);

    // 3. Pathologically tiny budget (15 tokens) cannot fit even 1 entry -> drops cleanly instead of blowing budget
    const tinyLens = compileRoleLens(baseState, {
      role: 'implementer',
      format: 'json',
      tokenBudget: 15
    });
    expect(tinyLens.estimated_tokens).toBeLessThanOrEqual(15);
  });
});

describe('Adversarial 5: Near-240 KiB payload overflow trimming without losing DO_NOT_RETRY', () => {
  it('prunes bloated checkpoints, evidence, archival/core history safely below 240 KiB while preserving all active DO_NOT_RETRY entries', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const state = createBlankIssueState('SYNC-6', 'Massive payload stress test');

    // Add 5 critical DO_NOT_RETRY guardrails
    for (let i = 0; i < 5; i++) {
      state.atoms.push({
        id: `dnr_keep_${i}`,
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: `critical.deadend.${i}`,
        scope: `src/critical${i}.ts`,
        normalized_key: `critical.deadend.${i}::src/critical${i}.ts`,
        statement: `DO NOT RETRY critical path ${i}`,
        tokens: tokenizeText(`critical deadend ${i}`),
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: 'DO_NOT_RETRY',
        tier: 'CORE',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        failure_reason: `Fatal guard ${i}`,
        failure_count: 3
      });
    }

    // Add 350 huge ARCHIVAL + CORE + SUPERSEDED atoms (~280+ KiB)
    for (let i = 0; i < 350; i++) {
      state.atoms.push({
        id: `bloat_${i}`,
        kind: i % 3 === 0 ? 'DECISION' : 'CONTEXT_FACT',
        symbol: `bloat.sym.${i}`,
        scope: `src/bloat${i}.ts`,
        normalized_key: `bloat.sym.${i}::src/bloat${i}.ts`,
        statement: `Bloated observation ${i} ` + 'A'.repeat(650),
        tokens: [`tok_${i}`, 'bloated', 'observation'],
        valid_at: '2026-12-08T09:00:00.000Z',
        invalid_at: i % 2 === 0 ? '2026-12-08T09:30:00.000Z' : null,
        ingested_at: '2026-12-08T09:00:00.000Z',
        status: i % 2 === 0 ? 'SUPERSEDED' : 'ACTIVE',
        tier: i % 3 === 0 ? 'CORE' : 'ARCHIVAL',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: i }
      });
    }

    // Add 40 bloated checkpoints (~60 KiB) + 30 bloated evidence items
    for (let i = 0; i < 40; i++) {
      state.checkpoints.push({
        checkpoint_id: `cp_SYNC-6_a${i}`,
        summary: `Huge checkpoint ${i} ` + 'B'.repeat(1200),
        files_touched: [`src/file${i}.ts`],
        next_step: 'Keep going',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: i },
        reconciliations: [],
        created_at: '2026-12-08T09:00:00.000Z'
      });
    }
    for (let i = 0; i < 30; i++) {
      state.evidence.push({
        ac_id: `AC-${(i % 3) + 1}`,
        claim: `Claim ${i} ` + 'C'.repeat(400),
        artifact_ref: `ci/run-${i}`,
        test_result: 'PASS',
        confidence: 0.9
      });
    }

    const rawBytes = Buffer.byteLength(JSON.stringify(state), 'utf8');
    expect(rawBytes).toBeGreaterThan(MAX_KVS_VALUE_BYTES);

    const saved = await repo.saveIssueState(state);
    const savedBytes = store.byteSizeOf('sm:issue:SYNC:SYNC-6');
    expect(savedBytes).toBeLessThanOrEqual(SOFT_KVS_VALUE_BYTES);
    expect(savedBytes).toBeLessThanOrEqual(MAX_KVS_VALUE_BYTES);

    // Every single archival chunk must also respect 240 KiB
    for (const k of store.snapshotKeys()) {
      expect(store.byteSizeOf(k)).toBeLessThanOrEqual(MAX_KVS_VALUE_BYTES);
    }

    // ALL 5 active DO_NOT_RETRY guardrails must survive intact!
    const survivingDnr = saved.atoms.filter((a) => a.status === 'DO_NOT_RETRY');
    expect(survivingDnr).toHaveLength(5);
    expect(survivingDnr.map((a) => a.id).sort()).toEqual([
      'dnr_keep_0',
      'dnr_keep_1',
      'dnr_keep_2',
      'dnr_keep_3',
      'dnr_keep_4'
    ]);
  });
});

describe('Adversarial 6: Simultaneous Jira AC edit (J bump) + stale agent checkpoint race & OCC', () => {
  it('retries cleanly on concurrent Jira trigger + checkpoint write collision without losing J, ACs, or agent atoms', async () => {
    const baseStore = new MemoryKvsStore();
    // Simulate real interleaving: delay every get() by 5ms so concurrent writers read the SAME initial revision before either commits!
    const racingAsyncStore: KeyValueStore = {
      async get<T>(key: string) {
        await new Promise((r) => setTimeout(r, 5));
        return baseStore.get<T>(key);
      },
      set: baseStore.set.bind(baseStore),
      delete: baseStore.delete.bind(baseStore),
      queryBeginsWith: baseStore.queryBeginsWith.bind(baseStore),
      transactSetMany: baseStore.transactSetMany.bind(baseStore),
      transactCompareAndSet: baseStore.transactCompareAndSet.bind(baseStore)
    };

    const repo = new SyncMindRepository(racingAsyncStore);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await svc.acquireLease({
      issueKey: 'SYNC-7',
      intent: 'Concurrent race test',
      passport: PASSPORT_A
    });
    const observedAtStart = { J: 1, C: 0, A: 0 };

    // Fire Jira AC edit trigger + agent checkpoint + second checkpoint concurrently!
    const [triggerRes, cpRes1, cpRes2] = await Promise.all([
      svc.handleJiraIssueUpdatedEvent({
        issue: {
          key: 'SYNC-7',
          fields: {
            summary: 'Concurrent race ticket',
            status: { name: 'In Progress' },
            description: '- AC-1: Enforce strict lease checks\n- AC-2: Preserve DO_NOT_RETRY guardrails\n- AC-3: Newly added mid-flight AC'
          }
        },
        changelog: { items: [{ field: 'description', fromString: '2 ACs', toString: '3 ACs' }] }
      }),
      svc.checkpoint({
        issueKey: 'SYNC-7',
        summary: 'Agent checkpoint 1',
        filesTouched: ['src/a.ts'],
        nextStep: 'Continue',
        observedClock: observedAtStart,
        leaseToken: lease.lease.token,
        passport: PASSPORT_A,
        atoms: [{ kind: 'DECISION', symbol: 'sym.one', scope: 'src/a.ts', statement: 'Keep atom one' }]
      }),
      svc.checkpoint({
        issueKey: 'SYNC-7',
        summary: 'Agent checkpoint 2',
        filesTouched: ['src/b.ts'],
        nextStep: 'Verify',
        observedClock: observedAtStart,
        leaseToken: lease.lease.token,
        passport: PASSPORT_A,
        atoms: [{ kind: 'DECISION', symbol: 'sym.two', scope: 'src/b.ts', statement: 'Keep atom two' }]
      })
    ]);

    expect(triggerRes.skipped).toBe(false);
    expect(cpRes1.status).toBe('CHECKPOINT_RECORDED');
    expect(cpRes2.status).toBe('CHECKPOINT_RECORDED');

    const finalState = (await repo.getIssueState('SYNC-7'))!;
    // Zero lost updates: J bumped to 2, A bumped to 2, all 3 ACs preserved, both checkpoints & both atoms preserved!
    expect(finalState.clock).toEqual({ J: 2, C: 0, A: 2 });
    expect(finalState.acceptance_criteria).toHaveLength(3);
    expect(finalState.checkpoints).toHaveLength(2);
    expect(finalState.atoms.some((a) => a.symbol === 'sym.one')).toBe(true);
    expect(finalState.atoms.some((a) => a.symbol === 'sym.two')).toBe(true);
    expect(finalState.revision).toBe(4); // acquireLease (1) + 3 concurrent writes

    // If an agent checkpoints with observedClock={J:1} AFTER J=2 committed, drift_warning flags J even on retry
    const staleCp = await svc.checkpoint({
      issueKey: 'SYNC-7',
      summary: 'Stale agent follow-up',
      filesTouched: ['src/c.ts'],
      nextStep: 'Refresh preflight',
      observedClock: { J: 1, C: 0, A: 2 },
      leaseToken: lease.lease.token,
      passport: PASSPORT_A
    });
    expect(staleCp.status).toBe('CHECKPOINT_RECORDED');
    if (staleCp.status === 'CHECKPOINT_RECORDED') {
      expect(staleCp.drift_warning?.stale_dimensions).toContain('J');
    }
  });

  it('throws OptimisticLockError after bounded retries under perpetual write contention', async () => {
    const inner = new MemoryKvsStore();
    const perpetuallyContendedStore: KeyValueStore = {
      get: inner.get.bind(inner),
      set: inner.set.bind(inner),
      delete: inner.delete.bind(inner),
      queryBeginsWith: inner.queryBeginsWith.bind(inner),
      transactSetMany: inner.transactSetMany.bind(inner),
      async transactCompareAndSet() {
        throw new OptimisticLockError('Simulated perpetual contention');
      }
    };
    const repo = new SyncMindRepository(perpetuallyContendedStore);

    await expect(
      repo.updateIssueState(
        'SYNC-8',
        (state) => ({ commit: true, nextState: state, result: null }),
        { maxRetries: 2 }
      )
    ).rejects.toBeInstanceOf(OptimisticLockError);
  });
});

describe('Adversarial 7: Deep Audit Hardening (Clause Polarity, Cross-Kind, Compacted Tokens, Evidence Overflow, ForgeKvsStore Lock CAS)', () => {
  it('catches multi-clause negation parity traps, remove/keep contradictions, asymmetric lengths, and cross-kind DO_NOT_RETRY clashes', () => {
    // Remove vs Keep contradiction
    expect(
      detectPolarityConflict('Keep hash tags for Redis keys', 'Remove hash tags for Redis keys').conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Keep hash tags for Redis keys', 'Do not remove hash tags for Redis keys').conflict
    ).toBe(false);

    // Multi-clause even-negation parity trap ("Do not use X and do not use Y" vs "Use X")
    expect(
      detectPolarityConflict('Use Redis cluster for sessions', 'Do not use Redis and do not use Memcached').conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Use Postgres for sessions', 'Never use Redis cluster; use Postgres for sessions').conflict
    ).toBe(false);
    expect(
      detectPolarityConflict('Use Redis cluster', 'Never use Redis cluster; use Postgres for sessions').conflict
    ).toBe(true);

    // Attribute antonym + negator trap ("Never store unencrypted tokens or plaintext secrets" vs "Store unencrypted tokens")
    expect(
      detectPolarityConflict(
        'Never store unencrypted tokens or plaintext secrets',
        'Store unencrypted tokens'
      ).conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Avoid storing tokens in plaintext', 'Encrypt tokens at rest').conflict
    ).toBe(false);

    // Asymmetric short negation on same (scope, symbol)
    const longShort = reconcileMemoryBatch(
      [
        ...reconcileMemoryBatch(
          [],
          [
            {
              kind: 'DECISION',
              symbol: 'redis.cluster',
              scope: 'src/redis.ts',
              statement: 'Use Redis cluster with hash tags and pipelining across multiple shards in production'
            }
          ],
          PASSPORT_A,
          { J: 1, C: 0, A: 1 }
        ).atoms
      ],
      [
        {
          kind: 'DECISION',
          symbol: 'redis.cluster',
          scope: 'src/redis.ts',
          statement: 'Do not use Redis'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(longShort.events[0].op).toBe('CONFLICT');

    // Cross-kind contradiction without supersedes_id: CONTRACT contradicting DO_NOT_RETRY on same (scope, symbol)
    const dnr = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Do not run KEYS * on Redis cluster',
          failure_reason: 'CROSSSLOT'
        }
      ],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 }
    );
    const crossKind = reconcileMemoryBatch(
      dnr.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Always run KEYS * on Redis cluster'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(crossKind.events[0].op).toBe('CONFLICT');
    expect(crossKind.atoms.find((a) => a.status === 'DO_NOT_RETRY')).toBeDefined();

    // Post-compaction empty tokens[] still deduplicates DO_NOT_RETRY & increments failure_count
    const compactedDnr = dnr.atoms.map((a) => ({ ...a, tokens: [] }));
    const repeatedDnr = reconcileMemoryBatch(
      compactedDnr,
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Do not run KEYS * on Redis cluster',
          failure_reason: 'CROSSSLOT'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(repeatedDnr.events[0].op).toBe('UPDATE');
    expect(repeatedDnr.atoms).toHaveLength(1);
    expect(repeatedDnr.atoms[0].failure_count).toBe(2);
  });

  it('resolves dangling conflict siblings and _conflict_ drift flags when superseded cleanly so submitEvidence reaches PASS', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await svc.acquireLease({ issueKey: 'SYNC-90', intent: 'Resolve conflict', passport: PASSPORT_A });
    const cp1 = await svc.checkpoint({
      issueKey: 'SYNC-90',
      summary: 'Initial decision',
      nextStep: 'Check',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Use Redis cluster for sessions' }]
    });
    const origId = cp1.status === 'CHECKPOINT_RECORDED' ? cp1.reconciliations[0].atom_id : '';

    await svc.checkpoint({
      issueKey: 'SYNC-90',
      summary: 'Contradiction',
      nextStep: 'Resolve',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Do NOT use Redis cluster for sessions' }]
    });

    // Resolve via supersedes_id
    await svc.checkpoint({
      issueKey: 'SYNC-90',
      summary: 'Resolved in favor of Postgres',
      nextStep: 'Submit evidence',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [
        {
          kind: 'DECISION',
          symbol: 'redis.mode',
          scope: 'src/redis.ts',
          statement: 'Do NOT use Redis cluster for sessions; use Postgres',
          supersedes_id: origId
        }
      ]
    });

    const afterResolve = (await repo.getIssueState('SYNC-90'))!;
    expect(afterResolve.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);
    expect(afterResolve.drift_flags.every((f) => f.resolved)).toBe(true);

    const ev = await svc.submitEvidence({
      issueKey: 'SYNC-90',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      observedClock: afterResolve.clock,
      evidence: [
        { ac_id: 'AC-1', claim: 'Verified', artifact_ref: 'tests/a.ts#1', test_result: 'PASS', confidence: 0.95 },
        { ac_id: 'AC-2', claim: 'Verified', artifact_ref: 'tests/b.ts#1', test_result: 'PASS', confidence: 0.95 }
      ]
    });
    expect(ev.status).toBe('EVIDENCE_RECORDED');
    if (ev.status === 'EVIDENCE_RECORDED') {
      expect(ev.confidence_receipt.verdict).toBe('PASS');
    }
  });

  it('handles null confidence, JSON-quoted filesTouched string, snake_case aliases, and empty sessionId in actions.ts', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await acquireLeaseAction(
      { issue_key: 'SYNC-91', intent: 'Aliases', ttl_seconds: '300', client: 'cursor', model: 'm', sessionId: '' },
      { accountId: 'acc-alias' },
      svc
    );
    expect(lease.lease.holder.session_id).toBe('acc-alias');

    const cp = await checkpointAction(
      {
        issue_key: 'SYNC-91',
        summary: 'Quoted comma string',
        next_step: 'Evidence',
        filesTouchedJson: '"src/a.ts, src/b.ts"',
        lease_token: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: ''
      },
      { accountId: 'acc-alias' },
      svc
    );
    expect(cp.status).toBe('CHECKPOINT_RECORDED');

    const ev = await submitEvidenceAction(
      {
        issue_key: 'SYNC-91',
        evidence_json: JSON.stringify([
          { ac_id: 'AC-1', claim: 'Ok', artifact_ref: 't#1', testResult: 'pass', confidence: null },
          { ac_id: 'AC-2', claim: 'Ok', artifact_ref: 't#2', testResult: 'pass', confidence: '' }
        ]),
        lease_token: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: ''
      },
      { accountId: 'acc-alias' },
      svc
    );
    expect(ev.status).toBe('EVIDENCE_RECORDED');
    if (ev.status === 'EVIDENCE_RECORDED') {
      // Null/empty confidence must default to 0.85 (VERIFIED), never 0 (PARTIAL)!
      expect(ev.confidence_receipt.verdict).toBe('PASS');
      expect(ev.confidence_receipt.coverage_score).toBe(100);
    }
  });

  it('compacts core_summary in compileRoleLens when needed to retain multiple Tier-1 DO_NOT_RETRY entries and prunes 250 KiB evidence without losing DO_NOT_RETRY', async () => {
    const state = createBlankIssueState('SYNC-92', 'Very detailed summary title for testing Tier-1 summary compaction behavior under tight budgets');
    state.atoms = [
      {
        id: 'dnr_a',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 's.one',
        scope: 'a.ts',
        normalized_key: 's.one::a.ts',
        statement: 'Avoid un-tagged scan',
        tokens: ['avoid', 'scan'],
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: 'DO_NOT_RETRY',
        tier: 'CORE',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        failure_reason: 'CROSSSLOT failure',
        failure_count: 1
      },
      {
        id: 'dnr_b',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 's.two',
        scope: 'b.ts',
        normalized_key: 's.two::b.ts',
        statement: 'Avoid none JWT alg',
        tokens: ['avoid', 'jwt'],
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: 'DO_NOT_RETRY',
        tier: 'CORE',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        failure_reason: 'Auth bypass',
        failure_count: 1
      }
    ];

    // Pick a budget tight enough that fullSummary + 2 entries overflows, while compactSummary + 2 entries fits
    const tightLens = compileRoleLens(state, { role: 'implementer', format: 'json', tokenBudget: 115 });
    expect(tightLens.estimated_tokens).toBeLessThanOrEqual(115);
    expect((tightLens.sections.do_not_retry_guardrails as unknown[]).length).toBe(2);

    // 260 KiB bloated evidence (10 items x 26 KiB) + 2 DO_NOT_RETRY atoms must fit <= 240 KiB and preserve both DO_NOT_RETRY!
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    for (let i = 0; i < 10; i++) {
      state.evidence.push({
        ac_id: `AC-${i + 1}`,
        claim: `Huge evidence payload ${i} ` + 'Z'.repeat(26_000),
        artifact_ref: `ci/run-${i}`,
        test_result: 'PASS',
        confidence: 0.95
      });
    }
    const saved = await repo.saveIssueState(state);
    expect(store.byteSizeOf('sm:issue:SYNC:SYNC-92')).toBeLessThanOrEqual(MAX_KVS_VALUE_BYTES);
    expect(saved.atoms.filter((a) => a.status === 'DO_NOT_RETRY')).toHaveLength(2);
  });

  it('prevents concurrent lost updates and double-applied checkpoints on ForgeKvsStore via FAIL_IF_EXISTS lock CAS', async () => {
    kvsSim.reset();
    const forgeStore = new ForgeKvsStore();
    const repo = new SyncMindRepository(forgeStore);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    const lease = await svc.acquireLease({
      issueKey: 'SYNC-93',
      intent: 'ForgeKvsStore concurrent race',
      passport: PASSPORT_A
    });

    const [trig, cp1, cp2] = await Promise.all([
      svc.handleJiraIssueUpdatedEvent({
        issue: {
          key: 'SYNC-93',
          fields: {
            summary: 'Concurrent Forge KVS ticket',
            status: { name: 'In Progress' },
            description: '- AC-1: Lock check\n- AC-2: DNR check\n- AC-3: Concurrent AC'
          }
        },
        changelog: { items: [{ field: 'description', fromString: '2 ACs', toString: '3 ACs' }] }
      }),
      svc.checkpoint({
        issueKey: 'SYNC-93',
        summary: 'Checkpoint A',
        filesTouched: ['src/a.ts'],
        nextStep: 'Next A',
        leaseToken: lease.lease.token,
        passport: PASSPORT_A,
        atoms: [{ kind: 'DECISION', symbol: 'sym.a', scope: 'src/a.ts', statement: 'Decision A' }]
      }),
      svc.checkpoint({
        issueKey: 'SYNC-93',
        summary: 'Checkpoint B',
        filesTouched: ['src/b.ts'],
        nextStep: 'Next B',
        leaseToken: lease.lease.token,
        passport: PASSPORT_A,
        atoms: [{ kind: 'DECISION', symbol: 'sym.b', scope: 'src/b.ts', statement: 'Decision B' }]
      })
    ]);

    expect(trig.skipped).toBe(false);
    expect(cp1.status).toBe('CHECKPOINT_RECORDED');
    expect(cp2.status).toBe('CHECKPOINT_RECORDED');

    const finalState = (await repo.getIssueState('SYNC-93'))!;
    expect(finalState.clock).toEqual({ J: 2, C: 0, A: 2 });
    expect(finalState.acceptance_criteria).toHaveLength(3);
    expect(finalState.checkpoints).toHaveLength(2);
    expect(finalState.atoms.some((a) => a.symbol === 'sym.a')).toBe(true);
    expect(finalState.atoms.some((a) => a.symbol === 'sym.b')).toBe(true);
    expect(finalState.revision).toBe(4);
    expect(kvsSim.kvMap.has('sm:lock:sm:issue:SYNC:SYNC-93')).toBe(false);
  });
});

describe('Adversarial 8: Dotted Identifiers, Symmetric Conflict Sibling Resolution & Stale-Lock Owner Safety', () => {
  it('keeps dotted filenames/identifiers intact in splitClauses so negative directives do not false-conflict', () => {
    const analysis = analyzePolarity('Do not import legacy.cron.ts');
    expect(analysis.clauses).toHaveLength(1);
    expect(analysis.clauses[0].polarity).toBe('NEGATIVE');
    expect(analysis.clauses[0].nonMetaTokens).toContain('legacy.cron.ts');
    expect(analysis.clauses[0].nonMetaTokens).not.toContain('cron');
    expect(analysis.clauses[0].nonMetaTokens).not.toContain('ts');

    // Previously split into ["do not import legacy", "cron" (POSITIVE), "ts" (POSITIVE)], triggering false conflict!
    expect(
      detectPolarityConflict('Do not import legacy.cron.ts', 'Do not use cron.ts', { sameSymbolScope: true }).conflict
    ).toBe(false);
    expect(
      detectPolarityConflict('Do not import legacy.cron.ts', 'Never import legacy.cron.ts', { sameSymbolScope: true }).conflict
    ).toBe(false);
    expect(
      detectPolarityConflict('Do not import legacy.cron.ts.', 'Avoid legacy.cron.ts', { sameSymbolScope: true }).conflict
    ).toBe(false);
    expect(
      detectPolarityConflict('Do not import legacy.cron.ts. Use modern.cron.ts.', 'Use modern.cron.ts', { sameSymbolScope: true }).conflict
    ).toBe(false);

    // True contradictions on dotted identifiers/filenames MUST still trigger CONFLICT
    expect(
      detectPolarityConflict('Do not import legacy.cron.ts', 'Import legacy.cron.ts', { sameSymbolScope: true }).conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Never use api.v1.client; use api.v2.client', 'Use api.v1.client', { sameSymbolScope: true }).conflict
    ).toBe(true);

    // End-to-end reconcileMemoryBatch check on dotted negative directives
    const r1 = reconcileMemoryBatch(
      [],
      [{ kind: 'NEGATIVE_KNOWLEDGE', symbol: 'legacy.cron', scope: 'src/index.ts', statement: 'Do not import legacy.cron.ts' }],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 }
    );
    const r2 = reconcileMemoryBatch(
      r1.atoms,
      [{ kind: 'NEGATIVE_KNOWLEDGE', symbol: 'legacy.cron', scope: 'src/index.ts', statement: 'Never import legacy.cron.ts' }],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(r2.events[0].op).not.toBe('CONFLICT');
  });

  it('resolves symmetric conflict siblings on supersedes_id while preserving DO_NOT_RETRY guardrails unless replaced by NEGATIVE_KNOWLEDGE', async () => {
    // 1) Superseding the SECOND conflicting atom (where target.conflicts_with_id === sibling.id) cleans up the first active atom
    const c1 = reconcileMemoryBatch(
      [],
      [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Use Redis cluster for sessions' }],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 }
    );
    const firstId = c1.atoms[0].id;

    const c2 = reconcileMemoryBatch(
      c1.atoms,
      [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Do NOT use Redis cluster for sessions' }],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(c2.events[0].op).toBe('CONFLICT');
    const secondId = c2.events[0].atom_id;
    expect(c2.atoms.find((a) => a.id === secondId)?.conflicts_with_id).toBe(firstId);

    const c3 = reconcileMemoryBatch(
      c2.atoms,
      [
        {
          kind: 'DECISION',
          symbol: 'redis.mode',
          scope: 'src/redis.ts',
          statement: 'Use Redis cluster for sessions with TLS',
          supersedes_id: secondId
        }
      ],
      PASSPORT_A,
      { J: 1, C: 0, A: 3 }
    );
    expect(c3.events[0].op).toBe('UPDATE');
    expect(c3.atoms.find((a) => a.id === firstId)?.status).toBe('SUPERSEDED');
    expect(c3.atoms.find((a) => a.id === secondId)?.status).toBe('SUPERSEDED');
    expect(c3.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);

    // 2) Service-level check: superseding the second conflicting atom clears _conflict_ drift flag and reaches PASS
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());
    const lease = await svc.acquireLease({ issueKey: 'SYNC-95', intent: 'Symmetric resolve', passport: PASSPORT_A });

    await svc.checkpoint({
      issueKey: 'SYNC-95',
      summary: 'First decision',
      nextStep: 'Check',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Use Redis cluster for sessions' }]
    });
    const cpConflict = await svc.checkpoint({
      issueKey: 'SYNC-95',
      summary: 'Second conflicting decision',
      nextStep: 'Resolve',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [{ kind: 'DECISION', symbol: 'redis.mode', scope: 'src/redis.ts', statement: 'Do NOT use Redis cluster for sessions' }]
    });
    const secondSvcAtomId = cpConflict.status === 'CHECKPOINT_RECORDED' ? cpConflict.reconciliations[0].atom_id : '';

    await svc.checkpoint({
      issueKey: 'SYNC-95',
      summary: 'Resolve by superseding second atom',
      nextStep: 'Submit evidence',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      atoms: [
        {
          kind: 'DECISION',
          symbol: 'redis.mode',
          scope: 'src/redis.ts',
          statement: 'Use Redis cluster for sessions with TLS',
          supersedes_id: secondSvcAtomId
        }
      ]
    });

    const state95 = (await repo.getIssueState('SYNC-95'))!;
    expect(state95.atoms.filter((a) => a.status === 'ACTIVE')).toHaveLength(1);
    expect(state95.drift_flags.every((f) => f.resolved)).toBe(true);

    const ev95 = await svc.submitEvidence({
      issueKey: 'SYNC-95',
      leaseToken: lease.lease.token,
      passport: PASSPORT_A,
      observedClock: state95.clock,
      evidence: [
        { ac_id: 'AC-1', claim: 'Verified', artifact_ref: 'tests/a.ts#1', test_result: 'PASS', confidence: 0.95 },
        { ac_id: 'AC-2', claim: 'Verified', artifact_ref: 'tests/b.ts#1', test_result: 'PASS', confidence: 0.95 }
      ]
    });
    expect(ev95.status).toBe('EVIDENCE_RECORDED');
    if (ev95.status === 'EVIDENCE_RECORDED') {
      expect(ev95.confidence_receipt.verdict).toBe('PASS');
    }

    // 3) Preserves sibling DO_NOT_RETRY when non-negative atom supersedes the conflicting CONTRACT atom
    const dnrBase = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Do not run KEYS * on Redis cluster',
          failure_reason: 'CROSSSLOT'
        }
      ],
      PASSPORT_A,
      { J: 1, C: 0, A: 1 }
    );
    const dnrId = dnrBase.atoms[0].id;

    const dnrConflict = reconcileMemoryBatch(
      dnrBase.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Always run KEYS * on Redis cluster'
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 2 }
    );
    expect(dnrConflict.events[0].op).toBe('CONFLICT');
    const contractConflictId = dnrConflict.events[0].atom_id;

    const resolvedWithContract = reconcileMemoryBatch(
      dnrConflict.atoms,
      [
        {
          kind: 'CONTRACT',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Use SCAN with hash tags on Redis cluster',
          supersedes_id: contractConflictId
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 3 }
    );
    expect(resolvedWithContract.events[0].op).toBe('UPDATE');
    expect(resolvedWithContract.atoms.find((a) => a.id === contractConflictId)?.status).toBe('SUPERSEDED');
    // Critical: DO_NOT_RETRY sibling MUST NOT be superseded by a CONTRACT atom!
    expect(resolvedWithContract.atoms.find((a) => a.id === dnrId)?.status).toBe('DO_NOT_RETRY');

    // 4) When replacement IS NEGATIVE_KNOWLEDGE, compatible DO_NOT_RETRY sibling IS cleanly superseded into the new DO_NOT_RETRY
    const resolvedWithNeg = reconcileMemoryBatch(
      dnrConflict.atoms,
      [
        {
          kind: 'NEGATIVE_KNOWLEDGE',
          symbol: 'redis.scan',
          scope: 'src/redis.ts',
          statement: 'Do not run KEYS * on Redis cluster; use SCAN with hash tags',
          failure_reason: 'CROSSSLOT',
          supersedes_id: contractConflictId
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 3 }
    );
    expect(resolvedWithNeg.events[0].op).toBe('UPDATE');
    expect(resolvedWithNeg.atoms.find((a) => a.id === contractConflictId)?.status).toBe('SUPERSEDED');
    expect(resolvedWithNeg.atoms.find((a) => a.id === dnrId)?.status).toBe('SUPERSEDED');
    expect(resolvedWithNeg.atoms.filter((a) => a.status === 'DO_NOT_RETRY')).toHaveLength(1);

    // 5) Still-conflicting replacement via supersedes_id retains remaining sibling & conflict link
    const stillConflicting = reconcileMemoryBatch(
      c2.atoms,
      [
        {
          kind: 'DECISION',
          symbol: 'redis.mode',
          scope: 'src/redis.ts',
          statement: 'Never use Redis cluster for sessions',
          supersedes_id: secondId
        }
      ],
      PASSPORT_B,
      { J: 1, C: 0, A: 3 }
    );
    expect(stillConflicting.atoms.find((a) => a.id === firstId)?.status).toBe('ACTIVE');
    const replacementId = stillConflicting.events[0].atom_id;
    expect(stillConflicting.atoms.find((a) => a.id === replacementId)?.conflicts_with_id).toBe(firstId);
  });

  it('does not delete another writer active lock in finally when a stalled writer 10s lock expires and is preempted', async () => {
    kvsSim.reset();
    kvsSim.getDelay.ms = 0;
    let fakeNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      const forgeStore = new ForgeKvsStore();
      const primaryKey = 'sm:issue:SYNC:SYNC-94';
      const lockKey = `sm:lock:${primaryKey}`;

      let w1HookDone = false;
      let w2Paused = false;
      let w2AcquiredResolve!: () => void;
      const w2AcquiredPromise = new Promise<void>((resolve) => {
        w2AcquiredResolve = resolve;
      });
      let resumeW2Resolve!: () => void;
      const resumeW2Promise = new Promise<void>((resolve) => {
        resumeW2Resolve = resolve;
      });
      let owner2 = '';
      let w2Promise!: Promise<void>;

      kvsSim.setOnGet(async (key: string) => {
        if (key !== primaryKey) return;

        if (!w1HookDone) {
          w1HookDone = true;
          // Simulate Writer 1 stalling >10s so its lock expires
          fakeNow += 11_000;

          // Writer 2 attempt 1 encounters FAIL_IF_EXISTS, probes expired lock, deletes it, and throws OptimisticLockError
          await expect(
            forgeStore.transactCompareAndSet(primaryKey, 0, [{ key: primaryKey, value: { revision: 1, writer: 'W2' } }])
          ).rejects.toBeInstanceOf(OptimisticLockError);

          // Writer 2 attempt 2 acquires the lock (owner2) and pauses mid-transaction before Writer 1 wakes up
          w2Paused = true;
          w2Promise = forgeStore.transactCompareAndSet(primaryKey, 0, [
            { key: primaryKey, value: { revision: 1, writer: 'W2' } }
          ]);
          await w2AcquiredPromise;
          owner2 = (JSON.parse(kvsSim.kvMap.get(lockKey)!) as { owner: string }).owner;
          return;
        }

        if (w2Paused) {
          w2Paused = false;
          w2AcquiredResolve();
          await resumeW2Promise;
        }
      });

      // Start Writer 1; it will stall in kvs.get(primaryKey), get preempted by Writer 2, and then run its finally block
      await expect(
        forgeStore.transactCompareAndSet(primaryKey, 0, [{ key: primaryKey, value: { revision: 1, writer: 'W1' } }])
      ).rejects.toBeInstanceOf(OptimisticLockError);

      // Critical invariant: Writer 1 MUST NOT have overwritten primaryKey AND MUST NOT have deleted Writer 2's active lock!
      expect(kvsSim.kvMap.get(primaryKey)).toBeUndefined();
      expect(kvsSim.kvMap.has(lockKey)).toBe(true);
      expect((JSON.parse(kvsSim.kvMap.get(lockKey)!) as { owner: string }).owner).toBe(owner2);

      // Now let Writer 2 resume and finish cleanly
      resumeW2Resolve();
      await w2Promise;

      expect(JSON.parse(kvsSim.kvMap.get(primaryKey)!)).toEqual({ revision: 1, writer: 'W2' });
      expect(kvsSim.kvMap.has(lockKey)).toBe(false);
    } finally {
      kvsSim.reset();
      nowSpy.mockRestore();
    }
  });
});

describe('Adversarial 9: Conjunction/Abbreviation/Curly-Quote Polarity, Multi-Reaper Lock Race, Quoted Budget & Drift Prefix Safety', () => {
  it('handles noun conjunctions, abbreviations, curly apostrophes, and trailing colons accurately in polarity detection', () => {
    // Noun conjunctions must NOT split into POSITIVE orphan clauses
    expect(
      detectPolarityConflict('Do not use Redis and Memcached', 'Never use Memcached', { sameSymbolScope: true }).conflict
    ).toBe(false);
    expect(
      detectPolarityConflict('Do not use Redis and Memcached', 'Use Memcached', { sameSymbolScope: true }).conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Never store unencrypted tokens and plaintext secrets', 'Encrypt secrets', {
        sameSymbolScope: true
      }).conflict
    ).toBe(false);

    // Verb conjunctions STILL split into independent clauses
    expect(
      detectPolarityConflict('Use Postgres and avoid Redis', 'Use Redis', { sameSymbolScope: true }).conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Do not use Redis and do not use Memcached', 'Never use Memcached', {
        sameSymbolScope: true
      }).conflict
    ).toBe(false);

    // Abbreviations (e.g., i.e.) must not split mid-sentence
    expect(
      detectPolarityConflict('Do not import e.g. legacy.cron.ts', 'Avoid legacy.cron.ts', {
        sameSymbolScope: true
      }).conflict
    ).toBe(false);

    // Curly apostrophe contractions (U+2019) & trailing colons
    expect(
      detectPolarityConflict('Don\u2019t use Redis cluster', 'Use Redis cluster', { sameSymbolScope: true }).conflict
    ).toBe(true);
    expect(
      detectPolarityConflict('Do not use Redis:', 'Use Redis', { sameSymbolScope: true }).conflict
    ).toBe(true);
  });

  it('prevents two contenders racing to reap an expired lock from deleting the winner active lock, and propagates non-lock 400 errors', async () => {
    kvsSim.reset();
    kvsSim.getDelay.ms = 0;
    const fakeNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      const forgeStore = new ForgeKvsStore();
      const primaryKey = 'sm:issue:SYNC:SYNC-96';
      const lockKey = `sm:lock:${primaryKey}`;

      // Seed an expired stale lock left behind by a crashed writer
      kvsSim.kvMap.set(lockKey, JSON.stringify({ owner: 'dead-writer', expiresAt: fakeNow - 1000 }));

      let lockReads = 0;
      let bothReadResolve!: () => void;
      const bothReadPromise = new Promise<void>((r) => {
        bothReadResolve = r;
      });
      let w2AcquiredResolve!: () => void;
      const w2AcquiredPromise = new Promise<void>((r) => {
        w2AcquiredResolve = r;
      });
      let resumeW2Resolve!: () => void;
      const resumeW2Promise = new Promise<void>((r) => {
        resumeW2Resolve = r;
      });
      let w3ResumeResolve!: () => void;
      const w3ResumePromise = new Promise<void>((r) => {
        w3ResumeResolve = r;
      });
      let pauseW2InPrimary = false;

      kvsSim.setOnGet(async (key: string) => {
        if (key === lockKey) {
          const cur = kvsSim.kvMap.get(lockKey);
          const owner = cur ? (JSON.parse(cur) as { owner?: string }).owner : undefined;
          if (owner === 'dead-writer') {
            lockReads += 1;
            if (lockReads === 1) {
              // Hold W2 after reading dead-writer until W3 ALSO reads dead-writer
              await bothReadPromise;
            } else if (lockReads === 2) {
              bothReadResolve();
              // Hold W3 until W2 has reaped dead-writer and acquired its fresh lock!
              await w3ResumePromise;
            }
          }
          return;
        }
        if (key === primaryKey && pauseW2InPrimary) {
          pauseW2InPrimary = false;
          w2AcquiredResolve();
          await resumeW2Promise;
        }
      });

      // W2 & W3 concurrently attempt CAS against the same expired lock
      const w2Attempt1 = forgeStore.transactCompareAndSet(primaryKey, 0, [
        { key: primaryKey, value: { revision: 1, writer: 'W2' } }
      ]);
      const w3Attempt1 = forgeStore.transactCompareAndSet(primaryKey, 0, [
        { key: primaryKey, value: { revision: 1, writer: 'W3' } }
      ]);

      await expect(w2Attempt1).rejects.toBeInstanceOf(OptimisticLockError);

      // Now W2 retries and acquires the fresh active lock, pausing inside primaryKey read
      pauseW2InPrimary = true;
      const w2Attempt2 = forgeStore.transactCompareAndSet(primaryKey, 0, [
        { key: primaryKey, value: { revision: 1, writer: 'W2' } }
      ]);
      await w2AcquiredPromise;
      const activeOwner2 = (JSON.parse(kvsSim.kvMap.get(lockKey)!) as { owner: string }).owner;
      expect(activeOwner2).not.toBe('dead-writer');

      // Let delayed W3 finish its stale-lock catch reaper -> MUST NOT delete W2's fresh lock!
      w3ResumeResolve();
      await expect(w3Attempt1).rejects.toBeInstanceOf(OptimisticLockError);

      expect(kvsSim.kvMap.has(lockKey)).toBe(true);
      expect((JSON.parse(kvsSim.kvMap.get(lockKey)!) as { owner: string }).owner).toBe(activeOwner2);

      // Let W2 commit cleanly
      resumeW2Resolve();
      await w2Attempt2;
      expect(JSON.parse(kvsSim.kvMap.get(primaryKey)!)).toEqual({ revision: 1, writer: 'W2' });
      expect(kvsSim.kvMap.has(lockKey)).toBe(false);

      // Non-lock HTTP 400 error when no lock exists MUST NOT be masked as OptimisticLockError
      const badReqErr = new Error('Provided request body is invalid') as Error & {
        code?: string;
        responseDetails?: { status?: number };
      };
      badReqErr.code = 'BAD_REQUEST';
      badReqErr.responseDetails = { status: 400 };
      kvsSim.setNextSetError(badReqErr);
      await expect(
        forgeStore.transactCompareAndSet(primaryKey, 1, [{ key: primaryKey, value: { revision: 2 } }])
      ).rejects.toThrow('Provided request body is invalid');
    } finally {
      kvsSim.reset();
      nowSpy.mockRestore();
    }
  });

  it('bounds escaped-quote core_summary to tokenBudget, preserves DO_NOT_RETRY over bloated confluence_adr_refs, and avoids drift prefix collision', async () => {
    // 1. Tight budget with quotes/backslashes in issue_summary must not exceed tokenBudget
    const quotedState = createBlankIssueState(
      'SYNC-97',
      'Fix "quoted" \\path\\bug\nand "escape" expansion under tight budgets'
    );
    const tightQuotedLens = compileRoleLens(quotedState, {
      role: 'implementer',
      format: 'json',
      tokenBudget: 14
    });
    expect(tightQuotedLens.estimated_tokens).toBeLessThanOrEqual(14);

    // 2. Bloated confluence_adr_refs (>250 KiB) must be cleared before touching DO_NOT_RETRY
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const bloatedConfState = createBlankIssueState('SYNC-98', 'Bloated ADR refs');
    bloatedConfState.atoms = [
      {
        id: 'dnr_guard',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'auth.legacy',
        scope: 'src/auth.ts',
        normalized_key: 'auth.legacy::src/auth.ts',
        statement: 'Do not use legacy MD5 token hashing',
        tokens: ['legacy', 'md5'],
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: 'DO_NOT_RETRY',
        tier: 'CORE',
        passport: PASSPORT_A,
        clock: { J: 1, C: 0, A: 1 },
        failure_reason: 'Weak digest',
        failure_count: 1
      }
    ];
    bloatedConfState.confluence_adr_refs = [
      {
        page_id: '9001',
        title: 'Bloated ADR ' + 'X'.repeat(50_000),
        version: 2,
        updated_at: '2026-12-08T10:00:00.000Z',
        content_hash: 'hash-1',
        linked_issues: Array.from({ length: 15_000 }, (_, i) => `SYNC-${i}`)
      }
    ];
    const saved98 = await repo.saveIssueState(bloatedConfState);
    expect(store.byteSizeOf('sm:issue:SYNC:SYNC-98')).toBeLessThanOrEqual(MAX_KVS_VALUE_BYTES);
    expect(saved98.atoms.filter((a) => a.status === 'DO_NOT_RETRY')).toHaveLength(1);

    // 3. Drift prefix collision + camelCase supersedesId/failureReason + resolveLoop redaction count
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());
    const lease = await acquireLeaseAction(
      { issueKey: 'SYNC-99', intent: 'Prefix & camelCase check', client: 'cursor', model: 'm', sessionId: 's-99' },
      {},
      svc
    );
    const cp1 = await checkpointAction(
      {
        issueKey: 'SYNC-99',
        summary: 'Seed two keys',
        nextStep: 'Conflict both',
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-99',
        atomsJson: JSON.stringify([
          { kind: 'DECISION', symbol: 'db', scope: 'src/a.ts', statement: 'Use pool for db' },
          { kind: 'DECISION', symbol: 'db', scope: 'src/a.ts.bak', statement: 'Use pool for backup' }
        ])
      },
      {},
      svc
    );
    const idShort = cp1.status === 'CHECKPOINT_RECORDED' ? cp1.reconciliations[0].atom_id : '';

    await checkpointAction(
      {
        issueKey: 'SYNC-99',
        summary: 'Contradict both keys',
        nextStep: 'Resolve only short key',
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-99',
        atomsJson: JSON.stringify([
          { kind: 'DECISION', symbol: 'db', scope: 'src/a.ts', statement: 'Do not use pool for db' },
          { kind: 'DECISION', symbol: 'db', scope: 'src/a.ts.bak', statement: 'Do not use pool for backup' }
        ])
      },
      {},
      svc
    );

    // Resolve ONLY db::src/a.ts using camelCase supersedesId + add DNR using camelCase failureReason
    await checkpointAction(
      {
        issueKey: 'SYNC-99',
        summary: 'Resolve only short key via camelCase supersedesId',
        nextStep: 'Resolve loop',
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-99',
        atomsJson: JSON.stringify([
          {
            kind: 'DECISION',
            symbol: 'db',
            scope: 'src/a.ts',
            statement: 'Do not use pool for db; use edge proxy',
            supersedesId: idShort
          },
          {
            kind: 'NEGATIVE_KNOWLEDGE',
            symbol: 'db.timeout',
            scope: 'src/a.ts',
            statement: 'Do not disable query timeout',
            failureReason: 'Connection exhaustion'
          }
        ])
      },
      {},
      svc
    );

    const midState = (await repo.getIssueState('SYNC-99'))!;
    const shortFlag = midState.drift_flags.find((f) => f.reason.includes('db::src/a.ts:'));
    const bakFlag = midState.drift_flags.find((f) => f.reason.includes('db::src/a.ts.bak:'));
    expect(shortFlag?.resolved).toBe(true);
    expect(bakFlag?.resolved).toBeFalsy();
    expect(midState.atoms.find((a) => a.symbol === 'db.timeout')?.failure_reason).toBe('Connection exhaustion');

    // Secret in resolveLoop resolutionSummary increments redaction_stats and does not leak
    const fakeResolveSecret = 'ATATT3x' + 'ResolveSecretValue1234567890';
    await resolveLoopAction(
      {
        issueKey: 'SYNC-99',
        resolutionSummary: `Completed with ${fakeResolveSecret}`,
        outcome: 'COMPLETED',
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'm',
        sessionId: 's-99'
      },
      {},
      svc
    );
    const finalState = (await repo.getIssueState('SYNC-99'))!;
    expect(finalState.redaction_stats.total_redactions).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(finalState)).not.toContain(fakeResolveSecret);
  });
});

describe('Adversarial 8: Judge Audit Hardening (Verdict Monotonicity, Human Evidence Clock, UI Polish & Scopes)', () => {
  it('enforces server-side verdict monotonicity in writeShadowVerdict and refuses to wipe drift flags unless deterministic baseReceipt is PASS', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const client = new AdversarialAtlassianClient();
    const svc = new SyncMindService(repo, client);

    // Hydrate issue with 2 required ACs (AC-1, AC-2) and zero evidence -> deterministic BLOCKED
    await svc.preflight({ issueKey: 'SYNC-101', passport: PASSPORT_A });
    await svc.flagDrift({
      issueKey: 'SYNC-101',
      reason: 'Confluence ADR v2 changed token rotation rule',
      severity: 'HIGH',
      passport: PASSPORT_B
    });

    // 1. Untrusted caller/LLM tries to force PASS on BLOCKED issue -> MUST clamp to BLOCKED & keep drift flag unresolved
    const blockedAttempt = await svc.writeShadowVerdict({
      issueKey: 'SYNC-101',
      verdict: 'PASS',
      rationale: 'Looks good to me (spoofed PASS)',
      passport: PASSPORT_B
    });
    expect(blockedAttempt.confidence_receipt.verdict).toBe('BLOCKED');
    expect(blockedAttempt.confidence_receipt.summary).toContain('clamped from requested PASS');
    const afterBlocked = (await repo.getIssueState('SYNC-101'))!;
    expect(afterBlocked.drift_flags.some((f) => !f.resolved && f.severity === 'HIGH')).toBe(true);

    // 2. Verify only AC-1 (50% coverage, AC-2 missing, HIGH drift active) -> deterministic DRIFT
    await svc.submitHumanEvidence({
      issueKey: 'SYNC-101',
      evidence: [
        {
          ac_id: 'AC-1',
          claim: 'Lease checks verified',
          artifact_ref: 'tests/lease.test.ts#L10',
          test_result: 'PASS',
          confidence: 0.95
        }
      ],
      passport: PASSPORT_A
    });

    // Caller tries to force PASS on DRIFT issue -> MUST clamp to DRIFT & preserve unresolved drift flags
    const driftAttempt = await svc.writeShadowVerdict({
      issueKey: 'SYNC-101',
      verdict: 'PASS',
      rationale: 'Ignoring missing AC-2 and HIGH drift',
      passport: PASSPORT_B
    });
    expect(driftAttempt.confidence_receipt.verdict).toBe('DRIFT');
    const afterDrift = (await repo.getIssueState('SYNC-101'))!;
    expect(afterDrift.drift_flags.some((f) => !f.resolved)).toBe(true);

    // 3. Even with 100% AC coverage, an active HIGH drift flag keeps baseReceipt at DRIFT -> cannot spoof PASS
    await svc.submitHumanEvidence({
      issueKey: 'SYNC-101',
      evidence: [
        {
          ac_id: 'AC-2',
          claim: 'Guardrails verified',
          artifact_ref: 'tests/guardrails.test.ts#L20',
          test_result: 'PASS',
          confidence: 0.96
        }
      ],
      passport: PASSPORT_A
    });
    const highDriftStillBlocksPass = await svc.writeShadowVerdict({
      issueKey: 'SYNC-101',
      verdict: 'PASS',
      rationale: 'Trying to clear unresolved HIGH drift via PASS',
      passport: PASSPORT_B
    });
    expect(highDriftStillBlocksPass.confidence_receipt.verdict).toBe('DRIFT');
    expect((await repo.getIssueState('SYNC-101'))!.drift_flags.some((f) => !f.resolved)).toBe(true);

    // 4. On a clean 100%-verified issue (zero HIGH drift, fresh J/C), caller CAN downgrade PASS -> DRIFT or BLOCKED,
    // and only PASS + baseReceipt PASS resolves remaining non-HIGH drift flags
    await svc.preflight({ issueKey: 'SYNC-102', passport: PASSPORT_A });
    await svc.flagDrift({
      issueKey: 'SYNC-102',
      reason: 'Minor formatting note',
      severity: 'MEDIUM',
      passport: PASSPORT_B
    });
    await svc.submitHumanEvidence({
      issueKey: 'SYNC-102',
      evidence: [
        { ac_id: 'AC-1', claim: 'AC-1 ok', artifact_ref: 't1', test_result: 'PASS', confidence: 0.98 },
        { ac_id: 'AC-2', claim: 'AC-2 ok', artifact_ref: 't2', test_result: 'PASS', confidence: 0.98 }
      ],
      passport: PASSPORT_A
    });
    const downgraded = await svc.writeShadowVerdict({
      issueKey: 'SYNC-102',
      verdict: 'DRIFT',
      rationale: 'Auditor manually requests follow-up',
      passport: PASSPORT_B
    });
    expect(downgraded.confidence_receipt.verdict).toBe('DRIFT');
    expect((await repo.getIssueState('SYNC-102'))!.drift_flags.some((f) => !f.resolved)).toBe(true);

    const legitimatePass = await svc.writeShadowVerdict({
      issueKey: 'SYNC-102',
      verdict: 'PASS',
      rationale: 'All ACs verified at current clock',
      passport: PASSPORT_B
    });
    expect(legitimatePass.confidence_receipt.verdict).toBe('PASS');
    expect((await repo.getIssueState('SYNC-102'))!.drift_flags.every((f) => f.resolved)).toBe(true);
  });

  it('submitHumanEvidence evaluates Confidence Receipt at nextClock with zero false-positive stale=[A]', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const svc = new SyncMindService(repo, new AdversarialAtlassianClient());

    await svc.preflight({ issueKey: 'SYNC-103', passport: PASSPORT_A });

    // Partial submission (1 of 2 ACs -> DRIFT) must NEVER report stale=[A]
    const partialRes = await svc.submitHumanEvidence({
      issueKey: 'SYNC-103',
      evidence: [
        {
          ac_id: 'AC-1',
          claim: 'Verified AC-1 in Jira UI',
          artifact_ref: 'tests/ac1.test.ts',
          test_result: 'PASS',
          confidence: 0.95
        }
      ],
      passport: PASSPORT_A
    });
    expect(partialRes.confidence_receipt.stale_dimensions).not.toContain('A');
    expect(partialRes.confidence_receipt.summary).not.toContain('stale=[A]');
    expect(partialRes.confidence_receipt.clock_at_audit.A).toBe(partialRes.clock.A);

    // Complete submission (both ACs -> PASS) produces clean native ADF without stale=[A] or markdown codeBlock
    const fullRes = await svc.submitHumanEvidence({
      issueKey: 'SYNC-103',
      evidence: [
        {
          ac_id: 'AC-2',
          claim: 'Verified AC-2 in Jira UI',
          artifact_ref: 'tests/ac2.test.ts',
          test_result: 'PASS',
          confidence: 0.95
        }
      ],
      passport: PASSPORT_A
    });
    expect(fullRes.confidence_receipt.verdict).toBe('PASS');
    expect(fullRes.confidence_receipt.stale_dimensions).toEqual([]);
    expect(fullRes.confidence_receipt.summary).not.toContain('stale=[A]');

    const { adf } = buildConfidenceReceiptAdf('SYNC-103', fullRes.state, fullRes.confidence_receipt);
    const adfContent = (adf.content ?? []) as Array<{ type?: string }>;
    expect(adfContent.some((n) => n.type === 'codeBlock')).toBe(false);
    expect(JSON.stringify(adf)).not.toContain('stale=[A]');
  });

  it('BlastRadiusSvg renders human contributor display names instead of raw Atlassian accountIds, and UI/manifest polish holds', () => {
    const userNode = {
      key: '712020:c7bf442a-1234-5678-9abc-def012345678',
      type: 'user' as const,
      title: 'Sandeep Saikia',
      source: 'twg' as const
    };
    const label = formatNeighborNodeLabel(userNode);
    const tooltip1 = formatNeighborNodeTooltip(userNode, 1);
    const tooltip2 = formatNeighborNodeTooltip(userNode, 2);

    expect(label).toBe('Sandeep Saikia');
    expect(label).not.toContain('712020:');
    expect(tooltip1).toContain('Sandeep Saikia');
    expect(tooltip1).not.toContain('712020:');
    expect(tooltip2).toContain('Sandeep Saikia');
    expect(tooltip2).not.toContain('712020:');

    // Fallback to key only when title is blank
    expect(formatNeighborNodeLabel({ key: '712020:fallback', type: 'user', title: '   ' })).toBe('712020:fallback');

    // Jira issue and Confluence ADR labels unchanged
    expect(formatNeighborNodeLabel({ key: 'KAN-2', type: 'jira_issue', title: 'Sibling' })).toBe('KAN-2');
    expect(formatNeighborNodeLabel({ key: '851969', type: 'confluence_page', title: 'DR-001' })).toBe('ADR #851969');

    // Control plane pluralization (singular "needs" vs plural "need")
    const singularBanner = getControlPlaneClarityBanner(
      { total_issues: 1, active_leases: 0, total_dead_ends: 1, drift_or_blocked: 1, total_reopens: 0 },
      'KAN',
      false
    );
    expect(singularBanner.headline).toContain('1 ticket in KAN needs attention');

    const pluralBanner = getControlPlaneClarityBanner(
      { total_issues: 2, active_leases: 0, total_dead_ends: 1, drift_or_blocked: 2, total_reopens: 0 },
      'KAN',
      false
    );
    expect(pluralBanner.headline).toContain('2 tickets in KAN need attention');

    // Structural wiring checks on UI components & least-privilege manifest
    const blastSrc = fs.readFileSync(
      path.resolve(__dirname, '..', 'static/syncmind-ui/src/components/BlastRadiusSvg.tsx'),
      'utf8'
    );
    expect(blastSrc).toContain('formatNeighborNodeLabel(n)');
    expect(blastSrc).toContain('formatNeighborNodeTooltip(n,');

    const bylineSrc = fs.readFileSync(
      path.resolve(__dirname, '..', 'src/frontend/confluence-byline.tsx'),
      'utf8'
    );
    expect(bylineSrc).toContain('<Strong>Linked Issues:</Strong>');
    expect(bylineSrc).toContain('<Badge appearance="primary">{statuses.length}</Badge>');

    const manifestSrc = fs.readFileSync(path.resolve(__dirname, '..', 'manifest.yml'), 'utf8');
    expect(manifestSrc).not.toContain('read:graph:team:atlassian');
  });
});
