import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const forgeMocks = vi.hoisted(() => {
  const asUserRequestJira = vi.fn();
  const asUserRequestConfluence = vi.fn();
  const asUserRequestTeamworkGraph = vi.fn();
  const asAppRequestJira = vi.fn();
  const asAppRequestConfluence = vi.fn();
  const getAppContext = vi.fn(() => ({
    installation: { contexts: [{ cloudId: 'cloud-1234' }] }
  }));

  const kvsTxBatches: Array<Array<{ key: string; value: unknown }>> = [];
  const kvsTransact = vi.fn(() => {
    const ops: Array<{ key: string; value: unknown }> = [];
    return {
      set(key: string, value: unknown) {
        ops.push({ key, value });
        return this;
      },
      async execute() {
        kvsTxBatches.push(ops);
      }
    };
  });

  return {
    asUserRequestJira,
    asUserRequestConfluence,
    asUserRequestTeamworkGraph,
    asAppRequestJira,
    asAppRequestConfluence,
    getAppContext,
    kvsTxBatches,
    kvsTransact
  };
});

vi.mock('@forge/api', () => {
  const apiObj = {
    asUser: () => ({
      requestJira: forgeMocks.asUserRequestJira,
      requestConfluence: forgeMocks.asUserRequestConfluence,
      requestTeamworkGraph: forgeMocks.asUserRequestTeamworkGraph
    }),
    asApp: () => ({
      requestJira: forgeMocks.asAppRequestJira,
      requestConfluence: forgeMocks.asAppRequestConfluence
    })
  };
  return {
    default: apiObj,
    getAppContext: forgeMocks.getAppContext,
    route: (strings: TemplateStringsArray, ...vals: unknown[]) =>
      strings.reduce((acc, s, i) => acc + s + (vals[i] !== undefined ? String(vals[i]) : ''), '')
  };
});

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
    query: vi.fn(),
    transact: forgeMocks.kvsTransact
  },
  WhereConditions: {
    beginsWith: (p: string) => ({ beginsWith: p })
  }
}));

import {
  ForgeAtlassianClient,
  parseIssueKeyFromWebUrl,
  PermissionDeniedError,
  type AccessibleJiraProject,
  type AtlassianClient,
  type AuthMode,
  type ConfluencePropertyReadResult,
  type ConfluenceSyncResult,
  type JiraHydrationResult
} from '../src/integrations/atlassian';
import {
  compileRoleLens,
  detectNeighborCollisions,
  estimateTokens,
  type ConfluenceAdrLinkState,
  type ConfluenceSpecMeta,
  type IssueMemoryState
} from '../src/kernel';
import { checkpointAction, preflightAction } from '../src/handlers/actions';
import { confluenceBylineDynamicProps, createUiResolver } from '../src/handlers/resolvers';
import { runFourEpochSandbox } from '../src/service/sandbox';
import { SyncMindService } from '../src/service/syncmind-service';
import {
  createBlankIssueState,
  ForgeKvsStore,
  MAX_KVS_TRANSACT_OPS,
  MemoryKvsStore,
  SyncMindRepository
} from '../src/storage/kvs-store';

function jsonRes(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

describe('Regression (a): ForgeAtlassianClient auth context, valid TWG, fail-closed permissions & Confluence Properties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgeMocks.kvsTxBatches.length = 0;
  });

  it('fails closed on /mypermissions error or missing permission', async () => {
    const client = new ForgeAtlassianClient();
    forgeMocks.asUserRequestJira.mockResolvedValueOnce(jsonRes({}, 403));
    await expect(client.assertUserPermission({ issueKey: 'SYNC-1' }, ['BROWSE_PROJECTS'])).rejects.toBeInstanceOf(
      PermissionDeniedError
    );

    forgeMocks.asUserRequestJira.mockResolvedValueOnce(
      jsonRes({ permissions: { BROWSE_PROJECTS: { havePermission: true }, EDIT_ISSUES: { havePermission: false } } })
    );
    expect(await client.hasUserPermission({ issueKey: 'SYNC-1' }, ['BROWSE_PROJECTS', 'EDIT_ISSUES'])).toBe(false);
  });

  it('uses api.asUser() strictly (never api.asApp()) during hydrateIssueGraph and executes ARI-keyed TWG query', async () => {
    const client = new ForgeAtlassianClient();

    forgeMocks.asUserRequestJira.mockImplementation(async (url: string) => {
      if (url.includes('/remotelink')) {
        return jsonRes([
          { object: { url: 'https://site.atlassian.net/wiki/spaces/ENG/pages/9001/ADR-14', title: 'ADR-14' } }
        ]);
      }
      if (url.includes('/issue/SYNC-10?')) {
        return jsonRes({
          id: '10010',
          fields: {
            summary: 'OAuth2 rotation',
            status: { name: 'In Progress' },
            description: '- AC-1: Rotate token',
            project: { id: '10001', key: 'SYNC' },
            issuelinks: [
              {
                type: { outward: 'blocks' },
                outwardIssue: { key: 'SYNC-11', fields: { summary: 'Sibling ticket' } }
              }
            ]
          }
        });
      }
      if (url.includes('/issue/SYNC-11?')) {
        return jsonRes({
          fields: {
            issuelinks: [
              {
                type: { outward: 'relates to' },
                outwardIssue: { key: 'SYNC-12', fields: { summary: '2-hop ticket' } }
              }
            ]
          }
        });
      }
      return jsonRes({}, 404);
    });

    forgeMocks.asUserRequestTeamworkGraph.mockImplementation(async (query: string, vars: Record<string, string>) => {
      if (query.includes('jiraSpaceWorkItems')) {
        expect(vars.spaceAri).toBe('ari:cloud:jira:cloud-1234:project/10001');
        expect(query).not.toContain('displayName');
        return jsonRes({
          data: {
            jiraSpaceWorkItems: {
              edges: [
                {
                  node: {
                    id: 'ari:cloud:jira:cloud-1234:issue/10010',
                    key: 'SYNC-10',
                    summary: 'OAuth2 rotation',
                    webUrl: 'https://site.atlassian.net/browse/SYNC-10',
                    status: { name: 'In Progress' },
                    assignee: { name: 'Alice' }
                  }
                }
              ]
            }
          }
        });
      }
      if (query.includes('confluencePageContributors')) {
        expect(vars.pageAri).toBe('ari:cloud:confluence:cloud-1234:page/9001');
        expect(query).not.toContain('displayName');
        return jsonRes({
          data: {
            confluencePageContributors: {
              edges: [{ node: { id: 'ari:cloud:identity::account/acc-10', accountId: 'acc-10', name: 'Bob' } }]
            }
          }
        });
      }
      return jsonRes({ data: null });
    });

    const res = await client.hydrateIssueGraph('SYNC-10');
    expect(res.twg_used).toBe(true);
    expect(res.confluence_page_ids).toEqual(['9001']);
    expect(res.neighbors.some((n) => n.key === 'SYNC-12' && n.hop === 2)).toBe(true);
    expect(res.neighbors.some((n) => n.key === 'acc-10' && n.source === 'twg')).toBe(true);
    expect(forgeMocks.asAppRequestJira).not.toHaveBeenCalled();
  });

  it('falls back cleanly when TWG returns errors and fails closed on Confluence 403', async () => {
    const client = new ForgeAtlassianClient();
    forgeMocks.asUserRequestJira.mockResolvedValueOnce(
      jsonRes({ id: '10099', fields: { summary: 'Fallback issue', status: { name: 'To Do' }, project: { id: '10001' } } })
    );
    forgeMocks.asUserRequestJira.mockResolvedValueOnce(jsonRes([]));
    forgeMocks.asUserRequestTeamworkGraph.mockResolvedValueOnce(
      jsonRes({ errors: [{ message: 'TWG not provisioned' }] })
    );

    const res = await client.hydrateIssueGraph('SYNC-99');
    expect(res.twg_used).toBe(false);
    expect(res.twg_fallback_reason).toContain('TWG not provisioned');

    forgeMocks.asUserRequestConfluence.mockResolvedValueOnce(jsonRes({}, 403));
    await expect(
      client.fetchConfluencePageSummary('9001', { authMode: 'user', failOnForbidden: true })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it('uses asUser by default and asApp only when explicitly requested for Confluence properties', async () => {
    const client = new ForgeAtlassianClient();
    forgeMocks.asUserRequestConfluence.mockResolvedValueOnce(jsonRes({ title: 'ADR', version: { number: 3 } }));
    forgeMocks.asUserRequestConfluence.mockResolvedValueOnce(
      jsonRes({ results: [{ id: 'prop-1', version: { number: 2 }, value: { page_id: '9001', version: 3 } }] })
    );

    const readRes = await client.readConfluencePageProperty<{ page_id: string; version: number }>(
      '9001',
      'syncmind-spec-meta'
    );
    expect(readRes.page_version).toBe(3);
    expect(readRes.value?.version).toBe(3);
    expect(forgeMocks.asAppRequestConfluence).not.toHaveBeenCalled();

    forgeMocks.asAppRequestConfluence.mockResolvedValueOnce(jsonRes({ results: [] }));
    forgeMocks.asAppRequestConfluence.mockResolvedValueOnce(jsonRes({ id: 'prop-new' }, 201));
    const upsertRes = await client.upsertConfluencePageProperty(
      '9001',
      'syncmind-spec-meta',
      { version: 3 },
      { authMode: 'app' }
    );
    expect(upsertRes.degraded).toBe(false);
    expect(forgeMocks.asAppRequestConfluence).toHaveBeenCalledTimes(2);
  });
});

describe('Regression (b): ForgeKvsStore >25-op transaction chunking', () => {
  beforeEach(() => {
    forgeMocks.kvsTxBatches.length = 0;
  });

  it('chunks transactSetMany batches to <= 25 operations per Forge KVS transaction', async () => {
    const store = new ForgeKvsStore();
    const items = Array.from({ length: 62 }, (_, i) => ({
      key: `sm:arch:SYNC:SYNC-1:${i}`,
      value: { idx: i }
    }));

    await store.transactSetMany(items);
    expect(forgeMocks.kvsTxBatches.length).toBe(3);
    expect(forgeMocks.kvsTxBatches[0]).toHaveLength(MAX_KVS_TRANSACT_OPS);
    expect(forgeMocks.kvsTxBatches[1]).toHaveLength(MAX_KVS_TRANSACT_OPS);
    expect(forgeMocks.kvsTxBatches[2]).toHaveLength(12);
  });
});

describe('Regression (c): Sibling-ticket contract collision detection & sandbox collision beat', () => {
  it('detects contract divergence, active lease file overlap, and BLOCKED/DRIFT siblings', () => {
    const local: IssueMemoryState = {
      ...createBlankIssueState('SYNC-101'),
      atoms: [
        {
          id: 'a1',
          kind: 'CONTRACT',
          symbol: 'redis.hashTag',
          scope: 'src/store/redis.ts',
          normalized_key: 'redis.hashtag::src/store/redis.ts',
          statement: 'Always wrap Redis multi-key operations in {auth:tok} hash tags',
          tokens: ['always', 'wrap', 'redis', 'multi-key', 'operations', 'auth:tok', 'hash', 'tags'],
          valid_at: '2026-12-08T10:00:00.000Z',
          invalid_at: null,
          ingested_at: '2026-12-08T10:00:00.000Z',
          status: 'ACTIVE',
          tier: 'CORE',
          passport: { client: 'cursor', model: 'c', session_id: 's1' },
          clock: { J: 1, C: 0, A: 1 }
        }
      ]
    };

    const neighbor: IssueMemoryState = {
      ...createBlankIssueState('SYNC-100'),
      lease: {
        issue_key: 'SYNC-100',
        token: 'tok-100',
        holder: { client: 'claude-code', model: 'opus', session_id: 's2' },
        intent: 'Refactor redis',
        acquired_at: '2026-12-08T09:55:00.000Z',
        expires_at: '2099-12-08T10:00:00.000Z',
        clock_at_acquire: { J: 1, C: 0, A: 1 }
      },
      atoms: [
        {
          id: 'b1',
          kind: 'CONTRACT',
          symbol: 'redis.hashTag',
          scope: 'src/store/redis.ts',
          normalized_key: 'redis.hashtag::src/store/redis.ts',
          statement: 'Remove hash tags completely and deploy flat cache keys',
          tokens: ['remove', 'hash', 'tags', 'completely', 'deploy', 'flat', 'cache', 'keys'],
          valid_at: '2026-12-08T10:00:00.000Z',
          invalid_at: null,
          ingested_at: '2026-12-08T10:00:00.000Z',
          status: 'ACTIVE',
          tier: 'CORE',
          passport: { client: 'claude-code', model: 'opus', session_id: 's2' },
          clock: { J: 1, C: 0, A: 1 }
        }
      ],
      last_receipt: {
        receipt_id: 'r1',
        issue_key: 'SYNC-100',
        verdict: 'BLOCKED',
        coverage_score: 0,
        clock_at_audit: { J: 1, C: 0, A: 1 },
        stale_dimensions: [],
        missing_acs: ['AC-1'],
        failed_acs: ['AC-1'],
        ac_matrix: [],
        summary: 'Redis test failed',
        auditor: { client: 'rovo', model: 'm', session_id: 's3' },
        created_at: '2026-12-08T10:00:00.000Z'
      }
    };

    const cols = detectNeighborCollisions(local, [{ state: neighbor, hop: 1 }], '2026-12-08T10:01:00.000Z');
    expect(cols.some((c) => c.kind === 'CONTRACT_DIVERGENCE')).toBe(true);
    expect(cols.some((c) => c.kind === 'ACTIVE_LEASE_OVERLAP')).toBe(true);
    expect(cols.some((c) => c.kind === 'NEIGHBOR_BLOCKED_OR_DRIFT')).toBe(true);
  });

  it('surfaces sibling collision in Epoch 2 of runFourEpochSandbox', async () => {
    const sim = await runFourEpochSandbox('COL');
    expect(sim.epochs[1].collisions.length).toBeGreaterThanOrEqual(1);
    expect(sim.epochs[1].collisions[0].neighbor_key).toBe('COL-100');
    expect(sim.preview_issues.length).toBe(2);
  });
});

describe('Regression (d): Corrected compileRoleLens token math', () => {
  it('computes non-double-counted estimated_tokens and honest raw_estimated_tokens / savings_pct', () => {
    const state: IssueMemoryState = {
      ...createBlankIssueState('SYNC-70', 'Optimize lens token estimator'),
      acceptance_criteria: [
        { id: 'AC-1', text: 'Avoid double counting retrieval tokens', required: true },
        { id: 'AC-2', text: 'Report raw vs compiled savings percentage', required: true }
      ],
      atoms: Array.from({ length: 14 }, (_, i) => ({
        id: `atom_${i}`,
        kind: i < 2 ? 'NEGATIVE_KNOWLEDGE' : 'CONTEXT_FACT',
        symbol: `sym.${i}`,
        scope: `src/mod${i}.ts`,
        normalized_key: `sym.${i}::src/mod${i}.ts`,
        statement: `Detailed working memory observation ${i} covering OAuth token rotation and cluster behavior`,
        tokens: ['detailed', 'working', 'memory', 'oauth', 'token', 'rotation'],
        valid_at: '2026-12-08T10:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-08T10:00:00.000Z',
        status: i < 2 ? 'DO_NOT_RETRY' : 'ACTIVE',
        tier: i < 2 ? 'CORE' : 'ARCHIVAL',
        passport: { client: 'cursor', model: 'c', session_id: 's1' },
        clock: { J: 1, C: 0, A: i + 1 }
      }))
    };

    const lens = compileRoleLens(state, { role: 'implementer', format: 'toon', tokenBudget: 800 });
    const serializedLensBody = JSON.stringify({
      core_summary: lens.core_summary,
      sections: lens.sections,
      toon_blocks: lens.toon_blocks
    });
    expect(lens.estimated_tokens).toBe(estimateTokens(serializedLensBody));
    expect(lens.raw_estimated_tokens).toBeGreaterThan(lens.estimated_tokens);
    expect(lens.savings_pct).toBeGreaterThan(0);
    expect(lens.toon_savings_pct).toBeGreaterThan(0);
  });
});

describe('Regression (e): Read-only non-mutation, EDIT_ISSUES authz, stale Shadow Audit, Confluence sync & MCP adapter compatibility', () => {
  class CrossProductMockClient implements AtlassianClient {
    public allowEdit = true;
    public pageVersion = 2;
    public storedProps = new Map<string, Record<string, unknown>>();

    async assertUserPermission(_t: { issueKey?: string; projectKey?: string }, perms: string[]) {
      if (perms.includes('EDIT_ISSUES') && !this.allowEdit) {
        throw new PermissionDeniedError('EDIT_ISSUES denied');
      }
    }

    async hasUserPermission(_t: { issueKey?: string; projectKey?: string }, perms: string[]) {
      if (perms.includes('EDIT_ISSUES')) return this.allowEdit;
      return true;
    }

    async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
      return {
        issue_key: issueKey,
        summary: 'Cross-product test',
        status: 'In Progress',
        acceptance_criteria: [{ id: 'AC-1', text: 'Verify ADR v2', required: true }],
        neighbors: [{ key: '9001', type: 'confluence_page', relation: 'confluence_adr', hop: 1, title: 'ADR-14', source: 'jira_rest_fallback' }],
        confluence_page_ids: ['9001'],
        twg_used: false
      };
    }

    async syncConfluenceSpecMetaProperty(meta: ConfluenceSpecMeta, _o?: { authMode?: AuthMode }): Promise<ConfluenceSyncResult> {
      this.storedProps.set(`${meta.page_id}:syncmind-spec-meta`, meta as unknown as Record<string, unknown>);
      return { installed: true, degraded: false, page_id: meta.page_id, version: meta.version, title: meta.title };
    }

    async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
      return { installed: true, degraded: false, page_id: pageId, version: this.pageVersion, title: 'ADR-14' };
    }

    async readConfluencePageProperty<T = unknown>(pageId: string, key: string): Promise<ConfluencePropertyReadResult<T>> {
      return {
        installed: true,
        degraded: false,
        page_id: pageId,
        page_version: this.pageVersion,
        page_title: 'ADR-14',
        value: this.storedProps.get(`${pageId}:${key}`) as T | undefined
      };
    }

    async upsertConfluencePageProperty(pageId: string, key: string, value: unknown): Promise<ConfluenceSyncResult> {
      this.storedProps.set(`${pageId}:${key}`, value as Record<string, unknown>);
      return { installed: true, degraded: false, page_id: pageId };
    }
  }

  it('prevents read-only viewers from mutating KVS on getIssuePanelData and enforces EDIT_ISSUES on writes', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const client = new CrossProductMockClient();
    client.allowEdit = false;

    const svc = new SyncMindService(repo, client);
    const resolver = createUiResolver(svc, repo, client);

    const panel = (await resolver({
      call: { functionKey: 'getIssuePanelData', payload: { issueKey: 'SYNC-301' } },
      context: {} as never
    })) as { can_edit: boolean; confluence_status: ConfluenceSyncResult | null };

    expect(panel.can_edit).toBe(false);
    expect(panel.confluence_status?.version).toBe(2);
    // KVS must remain empty for read-only viewer
    expect(await repo.getIssueState('SYNC-301')).toBeUndefined();

    // writeShadowVerdict and flagDrift require EDIT_ISSUES
    await expect(
      svc.writeShadowVerdict({ issueKey: 'SYNC-301', verdict: 'PASS', rationale: 'x' }, { requireUserAuth: true })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      svc.flagDrift({ issueKey: 'SYNC-301', reason: 'x', severity: 'HIGH' }, { requireUserAuth: true })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it('detects stale J/C clock during runShadowAuditLocal and avoids mutating KVS on autopsy preview', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const client = new CrossProductMockClient();
    const svc = new SyncMindService(repo, client);
    const resolver = createUiResolver(svc, repo, client);

    // Acquire lease at C=2, then Confluence advances to v3 -> preflight bumps C=3
    await svc.preflight({ issueKey: 'SYNC-302' });
    const lease = await svc.acquireLease({
      issueKey: 'SYNC-302',
      intent: 'Work',
      passport: { client: 'cursor', model: 'c', session_id: 's1' }
    });
    await svc.submitEvidence({
      issueKey: 'SYNC-302',
      leaseToken: lease.lease.token,
      passport: { client: 'cursor', model: 'c', session_id: 's1' },
      evidence: [{ ac_id: 'AC-1', claim: 'Ok', artifact_ref: 'tests/a.ts', test_result: 'PASS', confidence: 0.95 }]
    });

    client.pageVersion = 3;
    await svc.preflight({ issueKey: 'SYNC-302' });

    const auditRes = (await resolver({
      call: { functionKey: 'runShadowAuditLocal', payload: { issueKey: 'SYNC-302' } },
      context: { accountId: 'acc-1' } as never
    })) as { confidence_receipt: { verdict: string; stale_dimensions: string[] } };

    expect(auditRes.confidence_receipt.verdict).toBe('DRIFT');
    expect(auditRes.confidence_receipt.stale_dimensions).toContain('C');

    // Mirrored verdict should now appear in Confluence byline & dynamicProperties
    const byline = (await resolver({
      call: { functionKey: 'getConfluenceBylineSummary', payload: { pageId: '9001' } },
      context: {} as never
    })) as { issue_statuses: Array<{ issue_key: string; verdict: string }> };
    expect(byline.issue_statuses.find((s) => s.issue_key === 'SYNC-302')?.verdict).toBe('DRIFT');

    const dynProps = await confluenceBylineDynamicProps({ extension: { content: { id: '9001' } } }, {}, svc);
    expect(dynProps.title).toContain('v3');

    // Non-mutating autopsy preview must not persist to reopen_autopsies
    await resolver({
      call: { functionKey: 'triggerReopenAutopsy', payload: { issueKey: 'SYNC-302', preview: true } },
      context: {} as never
    });
    expect((await repo.getIssueState('SYNC-302'))?.reopen_autopsies).toHaveLength(0);
  });

  it('supports both flat manifest MCP inputs and nested passport/observedClock objects in actions.ts', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const client = new CrossProductMockClient();
    const svc = new SyncMindService(repo, client);

    const lease = await svc.acquireLease({
      issueKey: 'SYNC-303',
      intent: 'Test nested passport',
      passport: { client: 'antigravity', model: 'gemini', session_id: 'ag-1' }
    });

    const cp = await checkpointAction(
      {
        issueKey: 'SYNC-303',
        summary: 'Checkpoint via nested passport',
        nextStep: 'Done',
        leaseToken: lease.lease.token,
        passport: { client: 'antigravity', model: 'gemini', session_id: 'ag-1' },
        observedClock: { J: 1, C: 0, A: 0 },
        filesTouched: ['src/x.ts']
      },
      {},
      svc
    );
    expect(cp.status).toBe('CHECKPOINT_RECORDED');

    const pre = await preflightAction(
      { issueKey: 'SYNC-303', role: 'model_handoff', format: 'json' },
      {},
      svc
    );
    expect(pre.issue_key).toBe('SYNC-303');
  });
});

describe('Regression (f): Live TWG schema/op naming, MCP URL consistency, secret-scan safety & fresh-site degradation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces [company]_[operation] TWG query names, excludes JiraWorkItem.title, and extracts multi-edge siblings via key + webUrl fallback', async () => {
    const client = new ForgeAtlassianClient();
    const capturedQueries: string[] = [];

    forgeMocks.asUserRequestJira.mockImplementation(async (url: string) => {
      if (url.includes('/remotelink')) {
        return jsonRes([
          { object: { url: 'https://site.atlassian.net/wiki/spaces/ENG/pages/9001/ADR-14', title: 'ADR-14' } }
        ]);
      }
      if (url.includes('/issue/SYNC-10?')) {
        return jsonRes({
          id: '10010',
          fields: {
            summary: 'Primary ticket',
            status: { name: 'In Progress' },
            description: '- AC-1: Verify TWG siblings',
            project: { id: '10001', key: 'SYNC' },
            issuelinks: []
          }
        });
      }
      return jsonRes({}, 404);
    });

    forgeMocks.asUserRequestTeamworkGraph.mockImplementation(async (query: string) => {
      capturedQueries.push(query);
      expect(query).toMatch(/^\s*query\s+[a-z0-9]{3,}_[a-zA-Z0-9]{4,}/);
      expect(query).not.toMatch(/\bjiraWorkItem\b/);
      expect(query).not.toMatch(/\btitle\b/);

      if (query.includes('jiraSpaceWorkItems')) {
        return jsonRes({
          data: {
            jiraSpaceWorkItems: {
              edges: [
                {
                  node: {
                    id: 'ari:cloud:jira:cloud-1234:issue/10010',
                    key: 'SYNC-10',
                    summary: 'Primary ticket',
                    webUrl: 'https://site.atlassian.net/browse/SYNC-10',
                    status: { name: 'In Progress' }
                  }
                },
                {
                  node: {
                    id: 'ari:cloud:jira:cloud-1234:issue/10014',
                    key: 'SYNC-14',
                    summary: 'Session store contract',
                    webUrl: 'https://site.atlassian.net/browse/SYNC-14',
                    status: { name: 'To Do' }
                  }
                },
                {
                  node: {
                    id: 'ari:cloud:jira:cloud-1234:issue/10015',
                    summary: 'WebUrl fallback sibling',
                    webUrl: 'https://site.atlassian.net/browse/SYNC-15',
                    status: { name: 'In Review' }
                  }
                }
              ]
            }
          }
        });
      }

      return jsonRes({
        data: {
          confluencePageContributors: {
            edges: [{ node: { id: 'ari:cloud:identity::account/acc-22', accountId: 'acc-22', name: 'Dana' } }]
          }
        }
      });
    });

    const res = await client.hydrateIssueGraph('SYNC-10');
    expect(capturedQueries.some((q) => q.includes('syncmind_spaceWorkItems'))).toBe(true);
    expect(capturedQueries.some((q) => q.includes('syncmind_pageContributors'))).toBe(true);
    expect(res.twg_used).toBe(true);
    expect(res.neighbors.some((n) => n.key === 'SYNC-10')).toBe(false);
    expect(res.neighbors.find((n) => n.key === 'SYNC-14')).toMatchObject({
      type: 'jira_issue',
      hop: 2,
      relation: 'same_space_twg',
      title: 'Session store contract',
      source: 'twg'
    });
    expect(res.neighbors.find((n) => n.key === 'SYNC-15')).toMatchObject({
      type: 'jira_issue',
      hop: 2,
      relation: 'same_space_twg',
      title: 'WebUrl fallback sibling',
      source: 'twg'
    });
    expect(parseIssueKeyFromWebUrl('https://one-atlas-gpnz.atlassian.net/browse/PROJ-42')).toBe('PROJ-42');
  });

  it('keeps the manifest app UUID MCP endpoint consistent across UI/docs and avoids continuous fake secret literals', () => {
    const rootDir = path.resolve(__dirname, '..');
    const manifest = fs.readFileSync(path.join(rootDir, 'manifest.yml'), 'utf8');
    const match = /ari:cloud:ecosystem::app\/([0-9a-f-]{36})/i.exec(manifest);
    expect(match?.[1]).toBeTruthy();
    const expectedMcpUrl = `https://mcp.atlassian.com/forge/${match![1]}`;

    const filesToCheck = [
      'static/syncmind-ui/src/components/ProjectPageView.tsx',
      'README.md',
      'JUDGES.md',
      'DEVPOST_SUBMISSION.md',
      'docs/syncmind-mcp-client/SKILL.md'
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      expect(content).toContain(expectedMcpUrl);
    }

    const secretLiteralGuard = /\b(?:ATATT3x[A-Za-z0-9]{10,}|AKIA[A-Z0-9]{10,})\b/;
    const scanDirs = ['src', 'tests'];
    for (const dir of scanDirs) {
      const stack = [path.join(rootDir, dir)];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
            const text = fs.readFileSync(full, 'utf8');
            expect(secretLiteralGuard.test(text)).toBe(false);
          }
        }
      }
    }
  });

  it('degrades gracefully on fresh blank Jira projects (NEWPROJ) with 0 accessible spaces and absent Confluence', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);

    const freshClient: AtlassianClient = {
      async assertUserPermission(target, perms) {
        if (!target.projectKey && !target.issueKey && perms.includes('BROWSE_PROJECTS')) {
          throw new PermissionDeniedError('No spaces on site yet');
        }
      },
      async hasUserPermission(target, perms) {
        if (!target.projectKey && !target.issueKey && perms.includes('BROWSE_PROJECTS')) {
          return false;
        }
        return true;
      },
      async listAccessibleProjects(): Promise<AccessibleJiraProject[]> {
        return [];
      },
      async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
        return {
          issue_key: issueKey,
          summary: 'Fresh issue',
          status: 'To Do',
          acceptance_criteria: [],
          neighbors: [],
          confluence_page_ids: ['404999'],
          twg_used: false,
          twg_fallback_reason: 'TWG unavailable'
        };
      },
      async syncConfluenceSpecMetaProperty(meta): Promise<ConfluenceSyncResult> {
        return { installed: false, degraded: true, page_id: meta.page_id, reason: 'Confluence absent' };
      },
      async fetchConfluencePageSummary(pageId): Promise<ConfluenceSyncResult> {
        return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
      },
      async readConfluencePageProperty<T = unknown>(pageId: string): Promise<ConfluencePropertyReadResult<T>> {
        return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
      },
      async upsertConfluencePageProperty(pageId): Promise<ConfluenceSyncResult> {
        return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
      }
    };

    const svc = new SyncMindService(repo, freshClient);
    const resolver = createUiResolver(svc, repo, freshClient);

    const projectsRes = (await resolver({
      call: { functionKey: 'getAccessibleProjects', payload: {} },
      context: {} as never
    })) as { projects: AccessibleJiraProject[] };
    expect(projectsRes.projects).toEqual([]);

    const sandboxRes = (await resolver({
      call: { functionKey: 'runSandboxSimulation', payload: {} },
      context: {} as never
    })) as { epochs: unknown[] };
    expect(sandboxRes.epochs).toHaveLength(4);

    const panelRes = (await resolver({
      call: { functionKey: 'getIssuePanelData', payload: { issueKey: 'NEWPROJ-1' } },
      context: {} as never
    })) as {
      issue_key: string;
      state: IssueMemoryState;
      confluence_status: ConfluenceSyncResult | null;
    };
    expect(panelRes.issue_key).toBe('NEWPROJ-1');
    expect(panelRes.state.last_receipt).toBeNull();
    expect(panelRes.confluence_status).toMatchObject({ installed: false, degraded: true });
  });
});
