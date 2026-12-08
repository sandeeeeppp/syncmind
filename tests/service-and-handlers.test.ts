import { describe, expect, it } from 'vitest';
import {
  acquireLeaseAction,
  checkpointAction,
  flagDriftAction,
  preflightAction,
  resolveLoopAction,
  submitEvidenceAction,
  writeVerdictAction
} from '../src/handlers/actions';
import {
  confluencePageUpdatedTrigger,
  jiraIssueUpdatedTrigger
} from '../src/handlers/triggers';
import {
  PermissionDeniedError,
  type AtlassianClient,
  type AuthMode,
  type ConfluencePropertyReadResult,
  type ConfluenceSyncResult,
  type JiraHydrationResult
} from '../src/integrations/atlassian';
import { decodeToonTable, type ConfluenceSpecMeta } from '../src/kernel';
import { runFourEpochSandbox } from '../src/service/sandbox';
import { SyncMindService } from '../src/service/syncmind-service';
import { assertValidIssueKey, assertValidPageId, assertValidProjectKey } from '../src/storage/keys';
import { MAX_KVS_VALUE_BYTES, MemoryKvsStore, SyncMindRepository } from '../src/storage/kvs-store';

class MockAtlassianClient implements AtlassianClient {
  public allowPermission = true;
  public allowEditPermission = true;
  public twgUsed = true;
  public confluenceInstalled = true;
  public lastSyncedMeta: ConfluenceSpecMeta | null = null;
  public acList = [
    { id: 'AC-1', text: 'Persist sharded working memory under 240 KiB', required: true },
    { id: 'AC-2', text: 'Redact secrets before KVS write', required: true }
  ];

  async assertUserPermission(
    _target: { issueKey?: string; projectKey?: string },
    permissions: string[]
  ): Promise<void> {
    if (!this.allowPermission) {
      throw new PermissionDeniedError(`Denied: ${permissions.join(',')}`);
    }
    if (permissions.includes('EDIT_ISSUES') && !this.allowEditPermission) {
      throw new PermissionDeniedError(`Denied: EDIT_ISSUES`);
    }
  }

  async hasUserPermission(
    _target: { issueKey?: string; projectKey?: string },
    permissions: string[]
  ): Promise<boolean> {
    if (!this.allowPermission) return false;
    if (permissions.includes('EDIT_ISSUES') && !this.allowEditPermission) return false;
    return true;
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    return {
      issue_key: issueKey,
      summary: 'Implement SyncMind kernel',
      status: 'In Progress',
      acceptance_criteria: this.acList,
      neighbors: [
        {
          key: 'SYNC-10',
          type: 'jira_issue',
          relation: 'blocks',
          hop: 1,
          title: 'Core token parser',
          source: this.twgUsed ? 'twg' : 'jira_rest_fallback'
        },
        {
          key: '777',
          type: 'confluence_page',
          relation: 'confluence_adr',
          hop: 1,
          title: 'ADR-007 Memory Kernel',
          source: this.twgUsed ? 'twg' : 'jira_rest_fallback'
        }
      ],
      confluence_page_ids: ['777'],
      twg_used: this.twgUsed,
      twg_fallback_reason: this.twgUsed ? undefined : 'Clean site TWG node missing; used Jira REST fallback'
    };
  }

  async syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    _options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult> {
    this.lastSyncedMeta = meta;
    if (!this.confluenceInstalled) {
      return {
        installed: false,
        degraded: true,
        page_id: meta.page_id,
        reason: 'Confluence is not installed on site'
      };
    }
    return {
      installed: true,
      degraded: false,
      page_id: meta.page_id,
      version: meta.version,
      title: meta.title
    };
  }

  async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
    if (!this.confluenceInstalled) {
      return {
        installed: false,
        degraded: true,
        page_id: pageId,
        reason: 'Confluence not installed'
      };
    }
    return {
      installed: true,
      degraded: false,
      page_id: pageId,
      version: 1,
      title: 'ADR-007'
    };
  }

  async readConfluencePageProperty<T = unknown>(pageId: string): Promise<ConfluencePropertyReadResult<T>> {
    return {
      installed: this.confluenceInstalled,
      degraded: true,
      page_id: pageId,
      reason: 'Mock falls back to local KVS'
    };
  }

  async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
    return {
      installed: this.confluenceInstalled,
      degraded: !this.confluenceInstalled,
      page_id: pageId
    };
  }
}

describe('Storage Key Validation & Sharded KVS Repository', () => {
  it('rejects malformed or traversal-like keys', () => {
    expect(assertValidIssueKey('sync-42')).toBe('SYNC-42');
    expect(() => assertValidIssueKey('../etc/passwd')).toThrow();
    expect(() => assertValidProjectKey('bad key!')).toThrow();
    expect(() => assertValidPageId('abc-123')).toThrow();
  });

  it('stores sharded idx:PROJECT:ISSUE keys, enforces <240 KiB via archival offload, and redacts secrets', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const mockAtlassian = new MockAtlassianClient();
    const svc = new SyncMindService(repo, mockAtlassian);

    await svc.preflight({ issueKey: 'SYNC-50', role: 'implementer' }, { requireUserAuth: true });
    await svc.preflight({ issueKey: 'SYNC-51', role: 'implementer' }, { requireUserAuth: true });

    const keys = store.snapshotKeys();
    expect(keys).toContain('idx:SYNC:SYNC-50');
    expect(keys).toContain('idx:SYNC:SYNC-51');
    expect(keys).toContain('sm:issue:SYNC:SYNC-50');
    expect(keys).not.toContain('idx:SYNC'); // Never a monolithic project hot key

    const list = await repo.listProjectIssues('SYNC');
    expect(list.map((i) => i.issue_key).sort()).toEqual(['SYNC-50', 'SYNC-51']);

    // Check archival offloading & < 240 KiB cap under large payload
    const state = await repo.getOrCreateIssueState('SYNC-50');
    for (let i = 0; i < 650; i++) {
      state.atoms.push({
        id: `old_${i}`,
        kind: 'CONTEXT_FACT',
        symbol: `sym.${i}`,
        scope: `file.${i}.ts`,
        normalized_key: `sym.${i}::file.${i}.ts`,
        statement: `Superseded historical detail ${i} ` + 'x'.repeat(320),
        tokens: ['superseded', 'detail'],
        valid_at: '2026-12-08T00:00:00.000Z',
        invalid_at: '2026-12-08T01:00:00.000Z',
        ingested_at: '2026-12-08T00:00:00.000Z',
        status: 'SUPERSEDED',
        tier: 'ARCHIVAL',
        passport: { client: 'cursor', model: 'm', session_id: 's' },
        clock: { J: 1, C: 0, A: i }
      });
    }
    await repo.saveIssueState(state);
    expect(store.byteSizeOf('sm:issue:SYNC:SYNC-50')).toBeLessThanOrEqual(MAX_KVS_VALUE_BYTES);
    expect(store.snapshotKeys().some((k) => k.startsWith('sm:arch:SYNC:SYNC-50:'))).toBe(true);
  });
});

describe('Fail-Closed Authz, TWG Fallback & Graceful Confluence Degradation', () => {
  it('denies access when /rest/api/3/mypermissions rejects', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new MockAtlassianClient();
    atlassian.allowPermission = false;
    const svc = new SyncMindService(repo, atlassian);

    await expect(
      svc.preflight({ issueKey: 'SYNC-1' }, { requireUserAuth: true })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      svc.acquireLease({ issueKey: 'SYNC-1', intent: 'hack' }, { requireUserAuth: true })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(svc.getProjectDashboard('SYNC')).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it('falls back cleanly when TWG is unavailable and degrades gracefully when Confluence is absent', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new MockAtlassianClient();
    atlassian.twgUsed = false;
    atlassian.confluenceInstalled = false;
    const svc = new SyncMindService(repo, atlassian);

    const pre = await svc.preflight({ issueKey: 'SYNC-12', role: 'implementer' }, { requireUserAuth: true });
    expect(pre.twg_status.used).toBe(false);
    expect(pre.twg_status.fallback_reason).toContain('Jira REST fallback');

    const confRes = await svc.handleConfluencePageUpdatedEvent({
      content: { id: '777', title: 'ADR-007', version: { number: 2 } },
      linkedIssueKeys: ['SYNC-12']
    });
    expect(confRes.skipped).toBe(false);
    expect(confRes.confluence_sync?.installed).toBe(false);
    expect(confRes.confluence_sync?.degraded).toBe(true);

    const updatedIssue = await repo.getIssueState('SYNC-12');
    expect(updatedIssue?.clock.C).toBe(2);
  });
});

describe('Triggers & Idempotency', () => {
  it('ignores selfGenerated events, deduplicates by hash, bumps J, and builds Reopen Autopsy', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new MockAtlassianClient();
    const svc = new SyncMindService(repo, atlassian);

    const selfRes = await jiraIssueUpdatedTrigger({ selfGenerated: true, issue: { key: 'SYNC-9' } }, {}, svc);
    expect(selfRes.skipped).toBe(true);

    const ev = {
      issue: {
        key: 'SYNC-9',
        fields: { summary: 'Fix race', status: { name: 'Reopened' } }
      },
      changelog: {
        items: [{ field: 'status', fromString: 'Done', toString: 'Reopened' }]
      }
    };

    const first = await jiraIssueUpdatedTrigger(ev, {}, svc);
    expect(first.skipped).toBe(false);
    expect(first.clock?.J).toBe(2);
    expect(first.autopsy?.lanes).toHaveLength(3);

    const dup = await jiraIssueUpdatedTrigger(ev, {}, svc);
    expect(dup.skipped).toBe(true);
    expect(dup.reason).toBe('duplicate_event_hash');

    const confSelf = await confluencePageUpdatedTrigger({ selfGenerated: true }, {}, svc);
    expect(confSelf.skipped).toBe(true);
  });

  it('re-extracts ACs + flags MEDIUM drift on description edits without fromString/toString and deduplicates identical replays', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new MockAtlassianClient();
    const svc = new SyncMindService(repo, atlassian);

    const edit1 = {
      issue: {
        key: 'SYNC-55',
        fields: {
          summary: 'Harden OAuth2',
          status: { name: 'In Progress' },
          description: '- AC-1: Require PKCE\n- AC-2: Rotate refresh tokens'
        }
      },
      changelog: {
        items: [{ field: 'description' }]
      }
    };

    const res1 = await jiraIssueUpdatedTrigger(edit1, {}, svc);
    expect(res1.skipped).toBe(false);
    expect(res1.clock?.J).toBe(2);

    const state1 = await repo.getIssueState('SYNC-55');
    expect(state1?.acceptance_criteria.map((a) => a.id)).toEqual(['AC-1', 'AC-2']);
    expect(state1?.drift_flags.some((d) => d.severity === 'MEDIUM')).toBe(true);

    // Exact replay must be skipped as duplicate_event_hash
    const dup = await jiraIssueUpdatedTrigger(edit1, {}, svc);
    expect(dup.skipped).toBe(true);
    expect(dup.reason).toBe('duplicate_event_hash');

    // Consecutive different description edit (still omitting fromString/toString) must NOT be skipped
    const edit2 = {
      issue: {
        key: 'SYNC-55',
        fields: {
          summary: 'Harden OAuth2',
          status: { name: 'In Progress' },
          description: '- AC-1: Require PKCE\n- AC-2: Rotate refresh tokens\n- AC-3: Log audit trail'
        }
      },
      changelog: {
        items: [{ field: 'description' }]
      }
    };
    const res2 = await jiraIssueUpdatedTrigger(edit2, {}, svc);
    expect(res2.skipped).toBe(false);
    expect(res2.clock?.J).toBe(3);
    const state2 = await repo.getIssueState('SYNC-55');
    expect(state2?.acceptance_criteria).toHaveLength(3);
  });

  it('propagates Confluence C=2 clock into linked Jira preflight via syncConfluenceBylineSpec', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const syncedProps = new Map<string, ConfluenceSpecMeta>();

    const crossClient: AtlassianClient = {
      async assertUserPermission() {},
      async hasUserPermission() {
        return true;
      },
      async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
        return {
          issue_key: issueKey,
          summary: 'Cross-linked Confluence ADR test',
          status: 'In Progress',
          acceptance_criteria: [{ id: 'AC-1', text: 'Follow ADR v2', required: true }],
          neighbors: [],
          confluence_page_ids: ['3866625'],
          twg_used: false
        };
      },
      async syncConfluenceSpecMetaProperty(meta: ConfluenceSpecMeta): Promise<ConfluenceSyncResult> {
        syncedProps.set(meta.page_id, meta);
        return { installed: true, degraded: false, page_id: meta.page_id, version: meta.version, title: meta.title };
      },
      async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
        return { installed: true, degraded: false, page_id: pageId, version: 2, title: 'DR-001 Token Spec' };
      },
      async readConfluencePageProperty<T = unknown>(pageId: string, key: string): Promise<ConfluencePropertyReadResult<T>> {
        return {
          installed: true,
          degraded: false,
          page_id: pageId,
          page_version: 2,
          page_title: 'DR-001 Token Spec',
          value: (key === 'syncmind-spec-meta' ? syncedProps.get(pageId) : undefined) as T | undefined
        };
      },
      async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
        return { installed: true, degraded: false, page_id: pageId };
      }
    };

    const svc = new SyncMindService(repo, crossClient);
    const byline = await svc.syncConfluenceBylineSpec('3866625', 'SYNC-88');
    expect(byline.version).toBe(2);
    expect(byline.degraded).toBe(false);

    const pre = await svc.preflight({ issueKey: 'SYNC-88', hydrateRemote: true });
    expect(pre.state.clock.C).toBe(2);
    expect(pre.state.confluence_adr_refs.some((r) => r.page_id === '3866625' && r.version === 2)).toBe(true);
  });
});

describe('MCP & Rovo Action Handlers (Full 5-Tool + Shadow Audit Contract)', () => {
  it('executes preflight -> lease -> checkpoint (with secret redaction) -> submit-evidence -> shadow audit -> resolve-loop', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new MockAtlassianClient();
    const svc = new SyncMindService(repo, atlassian);

    const lease = await acquireLeaseAction(
      {
        issueKey: 'SYNC-77',
        intent: 'Implement MCP contract',
        ttlSeconds: 600,
        client: 'cursor',
        model: 'claude-3.7',
        sessionId: 'sess-77'
      },
      {},
      svc
    );
    expect(lease.status).toBe('ACQUIRED');

    const fakePersistSecret = 'ATATT3x' + 'SecretTokenNeverPersist123456';
    const cp = await checkpointAction(
      {
        issueKey: 'SYNC-77',
        summary: `Hit error with ${fakePersistSecret}`,
        nextStep: 'Submit evidence',
        filesTouchedJson: JSON.stringify(['src/a.ts']),
        atomsJson: JSON.stringify([
          {
            kind: 'NEGATIVE_KNOWLEDGE',
            symbol: 'api.retry',
            scope: 'src/a.ts',
            statement: 'Do not retry 400 validation errors',
            failure_reason: '400 Bad Request'
          },
          {
            kind: 'NEGATIVE_KNOWLEDGE',
            symbol: 'api.timeout',
            scope: 'src/b.ts',
            statement: 'Do not block main loop on sync DNS',
            failure_reason: 'ETIMEDOUT'
          }
        ]),
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'claude-3.7',
        sessionId: 'sess-77'
      },
      {},
      svc
    );
    expect(cp.status).toBe('CHECKPOINT_RECORDED');
    expect(cp.redaction_count).toBeGreaterThanOrEqual(1);

    const preToon = await preflightAction(
      {
        issueKey: 'SYNC-77',
        role: 'model_handoff',
        format: 'toon',
        client: 'claude-code',
        model: 'opus',
        sessionId: 'sess-claude'
      },
      {},
      svc
    );
    expect(preToon.compiled_lens.format).toBe('toon');
    expect(preToon.compiled_lens.toon_blocks?.do_not_retry).toBeDefined();
    const decoded = decodeToonTable(preToon.compiled_lens.toon_blocks!.do_not_retry);
    expect(decoded?.rows).toHaveLength(2);
    expect(JSON.stringify(preToon)).not.toContain(fakePersistSecret);

    const evRes = await submitEvidenceAction(
      {
        issueKey: 'SYNC-77',
        evidenceJson: JSON.stringify([
          { ac_id: 'AC-1', claim: 'Sharded under 240KiB', artifact_ref: 'tests/s.ts#1', test_result: 'PASS', confidence: 0.95 },
          { ac_id: 'AC-2', claim: 'Redacted secrets', artifact_ref: 'tests/r.ts#1', test_result: 'PASS', confidence: 0.98 }
        ]),
        observedClockJson: JSON.stringify(preToon.clock),
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'claude-3.7',
        sessionId: 'sess-77'
      },
      {},
      svc
    );
    expect(evRes.status).toBe('EVIDENCE_RECORDED');
    if (evRes.status === 'EVIDENCE_RECORDED') {
      expect(evRes.confidence_receipt.verdict).toBe('PASS');
    }

    const driftRes = await flagDriftAction(
      { issueKey: 'SYNC-77', reason: 'Minor ADR wording check', severity: 'LOW' },
      {},
      svc
    );
    expect(driftRes.status).toBe('DRIFT_FLAGGED');

    const verdictRes = await writeVerdictAction(
      { issueKey: 'SYNC-77', verdict: 'PASS', rationale: 'All ACs verified' },
      {},
      svc
    );
    expect(verdictRes.status).toBe('VERDICT_RECORDED');

    const resolved = await resolveLoopAction(
      {
        issueKey: 'SYNC-77',
        resolutionSummary: 'Done',
        outcome: 'COMPLETED',
        releaseLease: true,
        leaseToken: lease.lease.token,
        client: 'cursor',
        model: 'claude-3.7',
        sessionId: 'sess-77'
      },
      {},
      svc
    );
    expect(resolved.status).toBe('LOOP_RESOLVED');
    if (resolved.status === 'LOOP_RESOLVED') {
      expect(resolved.lease_released).toBe(true);
    }
  });
});

describe('4-Epoch Replay Reality Sandbox', () => {
  it('runs all 4 deterministic epochs cleanly with redaction, TOON, drift->PASS, and 3-lane autopsy', async () => {
    const sim = await runFourEpochSandbox('DEMO');
    expect(sim.issue_key).toBe('DEMO-101');
    expect(sim.epochs).toHaveLength(4);
    expect(sim.epochs[0].redaction_count).toBeGreaterThanOrEqual(2);
    expect(sim.epochs[1].dead_end_count).toBe(2);
    expect(sim.epochs[1].toon_preview).toContain('do_not_retry[2]');
    expect(sim.epochs[2].verdict).toBe('PASS');
    expect(sim.epochs[2].coverage_score).toBe(100);
    expect(sim.epochs[3].autopsy?.lanes).toHaveLength(3);
  });
});
