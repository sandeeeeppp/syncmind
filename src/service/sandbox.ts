import type {
  AtlassianClient,
  AuthMode,
  ConfluencePropertyReadResult,
  ConfluenceSyncResult,
  JiraHydrationResult
} from '../integrations/atlassian';
import type {
  CompiledLens,
  ConfidenceReceipt,
  ConfluenceSpecMeta,
  IssueMemoryState,
  NeighborCollision,
  ReopenAutopsy,
  VectorClock
} from '../kernel';
import { MemoryKvsStore, SyncMindRepository } from '../storage/kvs-store';
import { SyncMindService } from './syncmind-service';

export interface SandboxEpochSnapshot {
  epoch: 1 | 2 | 3 | 4;
  title: string;
  subtitle: string;
  events: string[];
  clock: VectorClock;
  active_lease_holder: string | null;
  dead_end_count: number;
  redaction_count: number;
  verdict: string;
  coverage_score: number;
  toon_preview: string | null;
  collisions: NeighborCollision[];
  state: IssueMemoryState;
  lens: CompiledLens;
  receipt: ConfidenceReceipt | null;
  autopsy: ReopenAutopsy | null;
}

export interface SandboxSimulationResult {
  project_key: string;
  issue_key: string;
  generated_at: string;
  preview_issues: import('../kernel').IssueIndexSummary[];
  epochs: SandboxEpochSnapshot[];
}

class SandboxAtlassianClient implements AtlassianClient {
  private issueKey: string;
  private acTexts: string[];
  private status: string;

  constructor(issueKey: string) {
    this.issueKey = issueKey;
    this.status = 'In Progress';
    this.acTexts = [
      'Rotate refresh token on every exchange',
      'Revoke entire token family on reuse detection'
    ];
  }

  setCriteria(texts: string[], status = this.status) {
    this.acTexts = texts;
    this.status = status;
  }

  async assertUserPermission(): Promise<void> {
    // Sandbox simulates verified user permission
  }

  async hasUserPermission(): Promise<boolean> {
    return true;
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    return {
      issue_key: issueKey,
      summary: 'Harden OAuth2 refresh token rotation & reuse revocation',
      status: this.status,
      acceptance_criteria: this.acTexts.map((text, idx) => ({
        id: `AC-${idx + 1}`,
        text,
        required: true
      })),
      neighbors: [
        {
          key: `${this.issueKey.split('-')[0]}-100`,
          type: 'jira_issue',
          relation: 'depends_on',
          hop: 1,
          title: 'Redis token family store',
          source: 'twg'
        },
        {
          key: '9001',
          type: 'confluence_page',
          relation: 'spec_doc',
          hop: 1,
          title: 'ADR-014 OAuth Token Rotation',
          source: 'twg'
        },
        {
          key: `${this.issueKey.split('-')[0]}-98`,
          type: 'jira_issue',
          relation: `via_${this.issueKey.split('-')[0]}-100`,
          hop: 2,
          title: 'Edge gateway JWT verifier',
          source: 'jira_rest_fallback'
        }
      ],
      confluence_page_ids: ['9001'],
      twg_used: true
    };
  }

  async syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    _options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult> {
    return {
      installed: true,
      degraded: false,
      page_id: meta.page_id,
      version: meta.version,
      title: meta.title
    };
  }

  async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
    return {
      installed: true,
      degraded: false,
      page_id: pageId,
      version: 1,
      title: 'ADR-014 OAuth Token Rotation'
    };
  }

  async readConfluencePageProperty<T = unknown>(pageId: string): Promise<ConfluencePropertyReadResult<T>> {
    return {
      installed: true,
      degraded: true,
      page_id: pageId,
      reason: 'Sandbox uses local MemoryKvsStore spec metadata'
    };
  }

  async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
    return {
      installed: true,
      degraded: false,
      page_id: pageId
    };
  }
}

export async function runFourEpochSandbox(projectKey = 'SYNC'): Promise<SandboxSimulationResult> {
  const cleanProj = /^[A-Z][A-Z0-9_]{0,30}$/.test(projectKey.toUpperCase())
    ? projectKey.toUpperCase()
    : 'SYNC';
  const issueKey = `${cleanProj}-101`;
  const neighborKey = `${cleanProj}-100`;

  const store = new MemoryKvsStore();
  const repo = new SyncMindRepository(store);
  const atlassian = new SandboxAtlassianClient(issueKey);
  const svc = new SyncMindService(repo, atlassian);

  const cursor = { client: 'cursor', model: 'claude-3.7-sonnet', session_id: 'sess-cursor-101' };
  const claude = { client: 'claude-code', model: 'claude-opus-4', session_id: 'sess-claude-202' };
  const shadow = { client: 'rovo-shadow-reviewer', model: 'atlassian-rovo', session_id: 'rovo-shadow-1' };

  // Seed 1-hop neighbor memory so BM25+RRF pulls cross-issue context
  const neighborLease = await svc.acquireLease({
    issueKey: neighborKey,
    intent: 'Configure Redis cluster hash-tag contract',
    ttlSeconds: 300,
    passport: cursor
  });
  await svc.checkpoint({
    issueKey: neighborKey,
    summary: 'Configured Redis cluster with TLS and hash-tag key prefix {auth:tok}',
    filesTouched: ['src/store/redis.ts'],
    nextStep: 'Expose revokeFamily(familyId)',
    leaseToken: neighborLease.lease.token,
    passport: cursor,
    atoms: [
      {
        kind: 'CONTRACT',
        symbol: 'redis.hashTag',
        scope: 'src/store/redis.ts',
        statement: 'Always wrap Redis multi-key operations in {auth:tok} hash tags on cluster mode',
        tier: 'CORE'
      }
    ]
  });
  await svc.submitEvidence({
    issueKey: neighborKey,
    leaseToken: neighborLease.lease.token,
    passport: cursor,
    evidence: [
      {
        ac_id: 'AC-1',
        claim: 'Redis cluster hash-tag store verified',
        artifact_ref: 'tests/redis.test.ts#L18',
        test_result: 'PASS',
        confidence: 0.98
      }
    ]
  });
  await svc.resolveLoop({
    issueKey: neighborKey,
    resolutionSummary: 'Neighbor hash-tag contract seeded',
    outcome: 'COMPLETED',
    releaseLease: true,
    leaseToken: neighborLease.lease.token,
    passport: cursor
  });

  // =========================================================================
  // EPOCH 1: Cursor Cold-Start, Cooperative Lease & Negative Knowledge + Redaction
  // =========================================================================
  await svc.handleConfluencePageUpdatedEvent({
    content: { id: '9001', title: 'ADR-014 OAuth Token Rotation', version: { number: 1 } },
    linkedIssueKeys: [issueKey]
  });
  await svc.preflight({ issueKey, role: 'implementer', format: 'json', passport: cursor });
  const e1Lease = await svc.acquireLease({
    issueKey,
    intent: 'Implement refresh token rotation & reuse detection',
    ttlSeconds: 900,
    passport: cursor
  });
  const demoSyntheticToken = 'ATATT3x' + 'DemoLeakToken1234567890abcdef';
  const e1Cp = await svc.checkpoint({
    issueKey,
    summary: `Added token rotation; hit Redis CROSSSLOT failure during Lua scan with token ${demoSyntheticToken}`,
    filesTouched: ['src/auth/refresh.ts', 'src/store/redis.ts'],
    nextStep: 'Switch to {auth:tok} hash-tagged family keys',
    leaseToken: e1Lease.lease.token,
    passport: cursor,
    atoms: [
      {
        kind: 'CONTRACT',
        symbol: 'auth.refresh.rotate',
        scope: 'src/auth/refresh.ts',
        statement: 'Rotate refresh token on every exchange and invalidate prior token atomically',
        tier: 'CORE'
      },
      {
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'auth.redis.scan',
        scope: 'src/store/redis.ts',
        statement: `Do not run un-tagged KEYS/SCAN Lua script on Redis cluster; leaked ${demoSyntheticToken} in debug log`,
        failure_reason: 'CROSSSLOT Keys in request do not hash to the same slot'
      }
    ]
  });
  const e1Pre = await svc.preflight({ issueKey, role: 'implementer', format: 'toon', passport: cursor });
  const e1State = (await repo.getIssueState(issueKey))!;

  const epoch1: SandboxEpochSnapshot = {
    epoch: 1,
    title: 'Epoch 1 — Cursor Cold-Start, Lease & Dead-End Redaction',
    subtitle: 'Cursor acquires cooperative lease, hits Redis CROSSSLOT dead-end, and SyncMind redacts secret before KVS persistence.',
    events: [
      `Linked ADR-014 v1 synced (C=1)`,
      `Lease acquired by cursor/claude-3.7-sonnet (${e1Lease.status})`,
      `Recorded CONTRACT + DO_NOT_RETRY negative knowledge`,
      `Auto-redacted ${e1Cp.status === 'CHECKPOINT_RECORDED' ? e1Cp.redaction_count : 0} secret token(s) before KVS write`
    ],
    clock: e1State.clock,
    active_lease_holder: e1State.lease ? `${e1State.lease.holder.client}/${e1State.lease.holder.model}` : null,
    dead_end_count: e1State.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length,
    redaction_count: e1State.redaction_stats.total_redactions,
    verdict: e1State.last_receipt?.verdict ?? 'PENDING',
    coverage_score: e1State.last_receipt?.coverage_score ?? 0,
    toon_preview: e1Pre.compiled_lens.toon_blocks
      ? Object.values(e1Pre.compiled_lens.toon_blocks).join('\n\n')
      : null,
    collisions: e1Pre.collisions,
    state: e1State,
    lens: e1Pre.compiled_lens,
    receipt: e1State.last_receipt,
    autopsy: null
  };

  // =========================================================================
  // EPOCH 2: Claude Code Handoff, Collision Guard & TOON Lens
  // =========================================================================
  const e2Collision = await svc.acquireLease({
    issueKey,
    intent: 'Take over family revocation tests',
    ttlSeconds: 900,
    passport: claude
  });
  await svc.resolveLoop({
    issueKey,
    resolutionSummary: 'Handing off to Claude Code with hash-tag contract and Redis dead-end recorded',
    outcome: 'HANDOFF',
    releaseLease: true,
    leaseToken: e1Lease.lease.token,
    passport: cursor
  });
  const e2Lease = await svc.acquireLease({
    issueKey,
    intent: 'Implement family revocation + unit tests',
    ttlSeconds: 900,
    passport: claude
  });
  await svc.checkpoint({
    issueKey,
    summary: 'Implemented revokeFamily using {auth:tok} hash tags; avoided un-tagged Lua scan dead-end',
    filesTouched: ['src/auth/family.ts', 'tests/auth.test.ts'],
    nextStep: 'Submit AC-1 & AC-2 test evidence',
    leaseToken: e2Lease.lease.token,
    passport: claude,
    atoms: [
      {
        kind: 'DECISION',
        symbol: 'auth.family.revocation',
        scope: 'src/auth/family.ts',
        statement: 'Revoke entire token family in single {auth:tok} pipeline on reuse detection',
        tier: 'CORE'
      },
      {
        kind: 'CONTRACT',
        symbol: 'redis.hashTag',
        scope: 'src/store/redis.ts',
        statement: 'Bypass hash tags for legacy single-key session lookups during migration',
        tier: 'CORE'
      },
      {
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'auth.jwt.noneAlg',
        scope: 'src/auth/verify.ts',
        statement: 'Do not use jsonwebtoken decode() without explicit algorithms:["RS256"] whitelist',
        failure_reason: 'Allows alg=none bypass in legacy test harness'
      }
    ]
  });
  const e2Pre = await svc.preflight({ issueKey, role: 'model_handoff', format: 'toon', passport: claude });
  const e2State = (await repo.getIssueState(issueKey))!;

  const epoch2: SandboxEpochSnapshot = {
    epoch: 2,
    title: 'Epoch 2 — Claude Code Handoff, Lease Guard & Sibling Collision',
    subtitle: 'Claude Code is blocked while Cursor holds the lease, receives TOON handoff, and triggers a sibling contract collision alert against SYNC-100.',
    events: [
      `Claude lease attempt blocked: ${e2Collision.status} (holder=cursor)`,
      `Cursor resolved loop (HANDOFF) & released cooperative lease`,
      `Claude acquired lease (${e2Lease.status}) & compiled TOON handoff lens`,
      `Sibling contract collision detected with ${neighborKey} (redis.hashTag)`,
      `2 DO_NOT_RETRY guardrails active in CORE memory`
    ],
    clock: e2State.clock,
    active_lease_holder: e2State.lease ? `${e2State.lease.holder.client}/${e2State.lease.holder.model}` : null,
    dead_end_count: e2State.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length,
    redaction_count: e2State.redaction_stats.total_redactions,
    verdict: e2State.last_receipt?.verdict ?? 'PENDING',
    coverage_score: e2State.last_receipt?.coverage_score ?? 0,
    toon_preview: e2Pre.compiled_lens.toon_blocks
      ? Object.values(e2Pre.compiled_lens.toon_blocks).join('\n\n')
      : null,
    collisions: e2Pre.collisions,
    state: e2State,
    lens: e2Pre.compiled_lens,
    receipt: e2State.last_receipt,
    autopsy: null
  };

  // =========================================================================
  // EPOCH 3: Jira AC + Confluence ADR Drift -> Shadow Reviewer -> PASS Receipt
  // =========================================================================
  atlassian.setCriteria([
    'Rotate refresh token on every exchange',
    'Revoke entire token family on reuse detection',
    'Emit immutable security audit event on token reuse'
  ]);
  await svc.handleJiraIssueUpdatedEvent({
    issue: {
      key: issueKey,
      fields: {
        summary: 'Harden OAuth2 refresh token rotation & reuse revocation',
        status: { name: 'In Review' },
        description:
          '- AC-1: Rotate refresh token on every exchange\n- AC-2: Revoke entire token family on reuse detection\n- AC-3: Emit immutable security audit event on token reuse'
      }
    },
    changelog: {
      items: [{ field: 'description', fromString: '2 ACs', toString: '3 ACs' }]
    }
  });
  await svc.handleConfluencePageUpdatedEvent({
    content: { id: '9001', title: 'ADR-014 OAuth Token Rotation', version: { number: 2 } },
    linkedIssueKeys: [issueKey]
  });

  // Claude checkpoints with stale clock (J:1, C:1) -> triggers DRIFT_WARNING
  const staleCp = await svc.checkpoint({
    issueKey,
    summary: 'Prepared PR before noticing AC-3 and ADR v2',
    filesTouched: ['src/auth/family.ts'],
    nextStep: 'Await review',
    observedClock: { J: 1, C: 1, A: 3 },
    leaseToken: e2Lease.lease.token,
    passport: claude
  });
  await svc.submitEvidence({
    issueKey,
    observedClock: { J: 1, C: 1, A: 3 },
    leaseToken: e2Lease.lease.token,
    passport: claude,
    evidence: [
      { ac_id: 'AC-1', claim: 'Rotation passes 14 unit tests', artifact_ref: 'tests/auth.test.ts#L12', test_result: 'PASS', confidence: 0.96 },
      { ac_id: 'AC-2', claim: 'Family revocation verified', artifact_ref: 'tests/auth.test.ts#L48', test_result: 'PASS', confidence: 0.94 }
    ]
  });
  await svc.flagDrift({
    issueKey,
    reason: 'Missing AC-3 audit event and stale truth clock (J/C updated)',
    severity: 'HIGH',
    passport: shadow
  });
  await svc.writeShadowVerdict({
    issueKey,
    verdict: 'DRIFT',
    rationale: 'AC-3 unverified and ADR-014 updated to v2',
    observedClock: { J: 1, C: 1, A: 3 },
    passport: shadow
  });

  // Agent refreshes, aligns sibling redis.hashTag contract, and closes AC-3 -> PASS
  const divergentHashTagAtom = e2State.atoms.find(
    (a) => a.symbol === 'redis.hashTag' && a.status === 'ACTIVE'
  );
  await svc.checkpoint({
    issueKey,
    summary: 'Aligned redis.hashTag contract with sibling ticket before closing AC-3',
    filesTouched: ['src/store/redis.ts', 'tests/audit.test.ts'],
    nextStep: 'Submit AC-3 evidence',
    leaseToken: e2Lease.lease.token,
    passport: claude,
    atoms: [
      {
        kind: 'CONTRACT',
        symbol: 'redis.hashTag',
        scope: 'src/store/redis.ts',
        statement: 'Always wrap Redis multi-key operations in {auth:tok} hash tags on cluster mode',
        tier: 'CORE',
        ...(divergentHashTagAtom ? { supersedes_id: divergentHashTagAtom.id } : {})
      }
    ]
  });
  const refreshedPre = await svc.preflight({ issueKey, role: 'human_reviewer', format: 'toon', passport: claude });
  await svc.submitEvidence({
    issueKey,
    observedClock: refreshedPre.clock,
    leaseToken: e2Lease.lease.token,
    passport: claude,
    evidence: [
      { ac_id: 'AC-3', claim: 'Audit event emitted on reuse', artifact_ref: 'tests/audit.test.ts#L22', test_result: 'PASS', confidence: 0.97 }
    ]
  });
  await svc.resolveLoop({
    issueKey,
    resolutionSummary: 'All 3 ACs verified against ADR-014 v2',
    outcome: 'COMPLETED',
    releaseLease: true,
    leaseToken: e2Lease.lease.token,
    passport: claude
  });
  const e3State = (await repo.getIssueState(issueKey))!;

  const epoch3: SandboxEpochSnapshot = {
    epoch: 3,
    title: 'Epoch 3 — Spec Drift Detection, Shadow Audit & PASS Receipt',
    subtitle: 'PM updates AC-3 & Confluence ADR v2 -> stale clock triggers Shadow DRIFT -> agent submits AC-3 evidence -> 100% PASS.',
    events: [
      `Jira J bumped + Confluence ADR-014 v2 bumped C`,
      `Stale checkpoint detected: ${(staleCp.status === 'CHECKPOINT_RECORDED' ? staleCp.drift_warning?.stale_dimensions.join(',') : undefined) ?? 'J,C'}`,
      `Shadow Reviewer flagged DRIFT (67% coverage, missing AC-3)`,
      `Agent synced clock, aligned redis.hashTag contract & submitted AC-3 -> PASS (100%)`
    ],
    clock: e3State.clock,
    active_lease_holder: e3State.lease ? `${e3State.lease.holder.client}/${e3State.lease.holder.model}` : null,
    dead_end_count: e3State.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length,
    redaction_count: e3State.redaction_stats.total_redactions,
    verdict: e3State.last_receipt?.verdict ?? 'PASS',
    coverage_score: e3State.last_receipt?.coverage_score ?? 100,
    toon_preview: refreshedPre.compiled_lens.toon_blocks
      ? Object.values(refreshedPre.compiled_lens.toon_blocks).join('\n\n')
      : null,
    collisions: refreshedPre.collisions,
    state: e3State,
    lens: refreshedPre.compiled_lens,
    receipt: e3State.last_receipt,
    autopsy: null
  };

  // =========================================================================
  // EPOCH 4: Post-Release Reopen -> 3-Lane Reopen Autopsy
  // =========================================================================
  const reopenRes = await svc.handleJiraIssueUpdatedEvent({
    issue: {
      key: issueKey,
      fields: {
        summary: 'Harden OAuth2 refresh token rotation & reuse revocation',
        status: { name: 'Reopened' }
      }
    },
    changelog: {
      items: [{ field: 'status', fromString: 'Done', toString: 'Reopened' }]
    }
  });
  const e4Pre = await svc.preflight({ issueKey, role: 'pm_drift', format: 'toon', passport: shadow });
  const e4State = (await repo.getIssueState(issueKey))!;

  const epoch4: SandboxEpochSnapshot = {
    epoch: 4,
    title: 'Epoch 4 — Issue Reopened & 3-Lane Autopsy',
    subtitle: 'Done -> Reopened transition fires Jira trigger, automatically attributing Intent Drift, Agent Handoff, and Evidence Gap lanes.',
    events: [
      `Jira status transition Done -> Reopened detected`,
      `3-Lane Reopen Autopsy generated (${reopenRes.autopsy?.autopsy_id ?? 'autopsy'})`,
      `Primary cause: ${reopenRes.autopsy?.primary_cause ?? 'Recorded'}`,
      `PM-Drift lens compiled for blast-radius triage`
    ],
    clock: e4State.clock,
    active_lease_holder: e4State.lease ? `${e4State.lease.holder.client}/${e4State.lease.holder.model}` : null,
    dead_end_count: e4State.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length,
    redaction_count: e4State.redaction_stats.total_redactions,
    verdict: e4State.last_receipt?.verdict ?? 'PASS',
    coverage_score: e4State.last_receipt?.coverage_score ?? 100,
    toon_preview: e4Pre.compiled_lens.toon_blocks
      ? Object.values(e4Pre.compiled_lens.toon_blocks).join('\n\n')
      : null,
    collisions: e4Pre.collisions,
    state: e4State,
    lens: e4Pre.compiled_lens,
    receipt: e4State.last_receipt,
    autopsy: reopenRes.autopsy ?? null
  };

  const previewIssues = await repo.listProjectIssues(cleanProj, 20);

  return {
    project_key: cleanProj,
    issue_key: issueKey,
    generated_at: new Date().toISOString(),
    preview_issues: previewIssues,
    epochs: [epoch1, epoch2, epoch3, epoch4]
  };
}
