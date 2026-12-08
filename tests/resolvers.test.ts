import { describe, expect, it } from 'vitest';
import { createUiResolver } from '../src/handlers/resolvers';
import {
  PermissionDeniedError,
  type AtlassianClient,
  type AuthMode,
  type ConfluencePropertyReadResult,
  type ConfluenceSyncResult,
  type JiraHydrationResult
} from '../src/integrations/atlassian';
import type { ConfluenceSpecMeta } from '../src/kernel';
import { SyncMindService } from '../src/service/syncmind-service';
import { MemoryKvsStore, SyncMindRepository } from '../src/storage/kvs-store';

class StubAtlassianClient implements AtlassianClient {
  public allow = true;
  public allowEdit = true;

  async assertUserPermission(_t: { issueKey?: string; projectKey?: string }, perms: string[]) {
    if (!this.allow) throw new PermissionDeniedError(`Denied ${perms.join(',')}`);
    if (perms.includes('EDIT_ISSUES') && !this.allowEdit) {
      throw new PermissionDeniedError(`Denied EDIT_ISSUES`);
    }
  }

  async hasUserPermission(_t: { issueKey?: string; projectKey?: string }, perms: string[]) {
    if (!this.allow) return false;
    if (perms.includes('EDIT_ISSUES') && !this.allowEdit) return false;
    return true;
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    return {
      issue_key: issueKey,
      summary: 'Resolver test issue',
      status: 'In Progress',
      acceptance_criteria: [{ id: 'AC-1', text: 'Verify resolver contract', required: true }],
      neighbors: [],
      confluence_page_ids: [],
      twg_used: false,
      twg_fallback_reason: 'Clean site fallback'
    };
  }

  async syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    _options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult> {
    return { installed: true, degraded: false, page_id: meta.page_id, version: meta.version };
  }

  async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
  }

  async readConfluencePageProperty<T = unknown>(pageId: string): Promise<ConfluencePropertyReadResult<T>> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
  }

  async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Confluence absent' };
  }
}

describe('UI Resolvers & Read-After-Write Race Safety', () => {
  it('routes issue context, confluence byline, issue panel, shadow audit, lease release, autopsy, project dashboard, and sandbox', async () => {
    const store = new MemoryKvsStore();
    const repo = new SyncMindRepository(store);
    const atlassian = new StubAtlassianClient();
    const service = new SyncMindService(repo, atlassian);
    const resolverHandler = createUiResolver(service, repo, atlassian as never);
    const callResolver = (
      functionKey: string,
      payload: Record<string, unknown>,
      context: Record<string, unknown> = {}
    ) => resolverHandler({ call: { functionKey, payload }, context: context as never }) as Promise<any>;

    await service.acquireLease({
      issueKey: 'SYNC-200',
      intent: 'Test lease',
      passport: { client: 'cursor', model: 'm1', session_id: 's1' }
    });

    const ctxSummary = await callResolver(
      'getIssueContextSummary',
      { issueKey: 'SYNC-200' },
      { accountId: 'acc-1' }
    );
    expect(ctxSummary.issue_key).toBe('SYNC-200');
    expect(ctxSummary.lease_holder).toContain('cursor');

    const byline = await callResolver('getConfluenceBylineSummary', { pageId: '555123' });
    expect(byline.page_id).toBe('555123');
    expect(byline.degraded).toBe(true);

    const panel = await callResolver('getIssuePanelData', {
      issueKey: 'SYNC-200',
      role: 'implementer',
      format: 'toon'
    });
    expect(panel.lens.role).toBe('implementer');

    const audit = await callResolver(
      'runShadowAuditLocal',
      { issueKey: 'SYNC-200' },
      { accountId: 'acc-1' }
    );
    expect(audit.status).toBe('VERDICT_RECORDED');

    const rel = await callResolver('releaseIssueLease', { issueKey: 'SYNC-200' });
    expect(rel.released).toBe(true);

    const autopsy = await callResolver('triggerReopenAutopsy', {
      issueKey: 'SYNC-200',
      fromStatus: 'Done',
      toStatus: 'Reopened'
    });
    expect(autopsy.autopsy.lanes).toHaveLength(3);

    const dash = await callResolver('getProjectDashboardData', { projectKey: 'SYNC' });
    expect(dash.stats.total_issues).toBe(1);
    expect(dash.stats.total_reopens).toBe(1);

    const sim = await callResolver('runSandboxSimulation', { projectKey: 'SYNC' });
    expect(sim.epochs).toHaveLength(4);

    // Fail-closed check
    atlassian.allow = false;
    await expect(
      callResolver('getIssuePanelData', { issueKey: 'SYNC-200' })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it('detects concurrent lease race via read-after-write verification', async () => {
    const inner = new MemoryKvsStore();
    // Simulate another writer winning the transaction right before read-back
    const racingStore = {
      get: inner.get.bind(inner),
      set: inner.set.bind(inner),
      delete: inner.delete.bind(inner),
      queryBeginsWith: inner.queryBeginsWith.bind(inner),
      async transactSetMany(items: Array<{ key: string; value: unknown }>) {
        await inner.transactSetMany(items);
        const stateItem = items.find((i) => i.key.startsWith('sm:issue:'));
        if (stateItem) {
          const stolen = JSON.parse(JSON.stringify(stateItem.value));
          stolen.lease.holder.session_id = 'rival-session';
          stolen.lease.token = 'rival-token';
          await inner.set(stateItem.key, stolen);
        }
      }
    };

    const repo = new SyncMindRepository(racingStore);
    const res = await repo.acquireCooperativeLease(
      'SYNC-999',
      { client: 'cursor', model: 'c', session_id: 'our-session' },
      'Edit'
    );
    expect(res.attempt.status).toBe('CONFLICT');
    expect(res.attempt.conflict_holder?.session_id).toBe('rival-session');
  });
});
