import api, { getAppContext, route } from '@forge/api';
import {
  extractAcceptanceCriteria,
  flattenAdfToText,
  type AcceptanceCriterion,
  type ConfluenceSpecMeta,
  type GraphNeighbor
} from '../kernel';
import { assertValidIssueKey, assertValidPageId, assertValidProjectKey } from '../storage/keys';

export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

export type AuthMode = 'user' | 'app';

export interface JiraHydrationResult {
  issue_key: string;
  summary: string;
  status: string;
  acceptance_criteria: AcceptanceCriterion[];
  neighbors: GraphNeighbor[];
  confluence_page_ids: string[];
  twg_used: boolean;
  twg_fallback_reason?: string;
}

export interface ConfluenceSyncResult {
  installed: boolean;
  degraded: boolean;
  page_id: string;
  version?: number;
  title?: string;
  reason?: string;
}

export interface ConfluencePropertyReadResult<T = unknown> {
  installed: boolean;
  degraded: boolean;
  page_id: string;
  page_version?: number;
  page_title?: string;
  prop_id?: string;
  prop_version?: number;
  value?: T;
  reason?: string;
}

export interface AccessibleJiraProject {
  id?: string;
  key: string;
  name: string;
}

export interface JiraCommentPostResult {
  posted: boolean;
  comment_id?: string;
  comment_url?: string;
  reason?: string;
}

export interface AtlassianClient {
  assertUserPermission(target: { issueKey?: string; projectKey?: string }, permissions: string[]): Promise<void>;
  hasUserPermission(target: { issueKey?: string; projectKey?: string }, permissions: string[]): Promise<boolean>;
  listAccessibleProjects?(maxResults?: number): Promise<AccessibleJiraProject[]>;
  postIssueComment?(issueKey: string, adfDoc: Record<string, unknown>): Promise<JiraCommentPostResult>;
  hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult>;
  syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult>;
  fetchConfluencePageSummary(
    pageId: string,
    options?: { authMode?: AuthMode; failOnForbidden?: boolean }
  ): Promise<ConfluenceSyncResult>;
  readConfluencePageProperty<T = unknown>(
    pageId: string,
    key: string,
    options?: { authMode?: AuthMode; failOnForbidden?: boolean }
  ): Promise<ConfluencePropertyReadResult<T>>;
  upsertConfluencePageProperty(
    pageId: string,
    key: string,
    value: unknown,
    options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult>;
}

const TWG_SPACE_WORK_ITEMS_QUERY = `
  query syncmind_spaceWorkItems($spaceAri: ID!, $first: Int) {
    jiraSpaceWorkItems(spaceAri: $spaceAri, first: $first) {
      edges {
        node {
          ... on JiraWorkItem {
            id
            key
            summary
            webUrl
            status { name }
            assignee { name }
          }
        }
      }
    }
  }
`;

export function parseIssueKeyFromWebUrl(url?: string): string | null {
  if (!url) return null;
  const m = /\/browse\/([A-Z][A-Z0-9_]+-\d+)/i.exec(url);
  return m?.[1] ? m[1].toUpperCase() : null;
}

const TWG_PAGE_CONTRIBUTORS_QUERY = `
  query syncmind_pageContributors($pageAri: ID!) {
    confluencePageContributors(id: $pageAri, first: 6) {
      edges {
        node {
          ... on AtlassianUser {
            id
            accountId
            name
          }
        }
      }
    }
  }
`;

export function parseConfluencePageIdFromUrl(url: string): string | null {
  const m = /\/wiki\/spaces\/[^/]+\/pages\/(\d+)/i.exec(url) ?? /[?&]pageId=(\d+)/i.exec(url);
  return m?.[1] ?? null;
}

export function isConfluenceMissingError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /not installed|404|410|product.*not.*available|no confluence/i.test(msg);
}

function resolveCloudIdSafe(): string | undefined {
  try {
    const appCtx = getAppContext();
    const contexts = appCtx?.installation?.contexts ?? [];
    for (const ctx of contexts) {
      if (ctx?.cloudId) return ctx.cloudId;
      const str = typeof ctx?.toString === 'function' ? ctx.toString() : '';
      const match = /\/site\/([a-z0-9-]+)/i.exec(str);
      if (match?.[1]) return match[1];
    }
  } catch {
    // Non-fatal in unit tests or offline invocation contexts
  }
  return undefined;
}

function selectConfluenceClient(authMode: AuthMode = 'user') {
  return authMode === 'app' ? api.asApp() : api.asUser();
}

/**
 * Production Forge Atlassian API client:
 * - Fail-closed /rest/api/3/mypermissions check via api.asUser()
 * - Strictly api.asUser() for all user-triggered Jira, TWG & Confluence reads/writes (api.asApp() only in triggers)
 * - Valid ARI-keyed Teamwork Graph queries (jiraSpaceWorkItems, confluencePageContributors) with Jira REST fallback
 * - Graceful requestConfluence degradation when Confluence is not installed
 */
export class ForgeAtlassianClient implements AtlassianClient {
  async assertUserPermission(
    target: { issueKey?: string; projectKey?: string },
    permissions: string[]
  ): Promise<void> {
    const permList = permissions.join(',');
    const queryRoute = target.issueKey
      ? route`/rest/api/3/mypermissions?issueKey=${assertValidIssueKey(target.issueKey)}&permissions=${permList}`
      : target.projectKey
        ? route`/rest/api/3/mypermissions?projectKey=${assertValidProjectKey(target.projectKey)}&permissions=${permList}`
        : route`/rest/api/3/mypermissions?permissions=${permList}`;

    let response;
    try {
      response = await api.asUser().requestJira(queryRoute, {
        headers: { Accept: 'application/json' }
      });
    } catch (err) {
      throw new PermissionDeniedError(
        `Fail-closed permission check could not verify user context: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (!response.ok) {
      throw new PermissionDeniedError(
        `Fail-closed permission check returned HTTP ${response.status} for [${permList}].`
      );
    }

    const body = (await response.json()) as {
      permissions?: Record<string, { havePermission?: boolean }>;
    };

    for (const perm of permissions) {
      if (body.permissions?.[perm]?.havePermission !== true) {
        throw new PermissionDeniedError(
          `User lacks required Jira permission "${perm}" on ${target.issueKey ?? target.projectKey ?? 'site'}.`
        );
      }
    }
  }

  async hasUserPermission(
    target: { issueKey?: string; projectKey?: string },
    permissions: string[]
  ): Promise<boolean> {
    try {
      await this.assertUserPermission(target, permissions);
      return true;
    } catch {
      return false;
    }
  }

  async listAccessibleProjects(maxResults = 25): Promise<AccessibleJiraProject[]> {
    const limit = Math.max(1, Math.min(50, Math.floor(maxResults)));
    try {
      const res = await api.asUser().requestJira(
        route`/rest/api/3/project/search?maxResults=${limit}`,
        { headers: { Accept: 'application/json' } }
      );
      if (res.status === 401 || res.status === 403) {
        throw new PermissionDeniedError(`User lacks Jira project discovery access (HTTP ${res.status}).`);
      }
      if (!res.ok) {
        return [];
      }
      const data = (await res.json()) as {
        values?: Array<{ id?: string; key?: string; name?: string }>;
      };
      const out: AccessibleJiraProject[] = [];
      for (const proj of data.values ?? []) {
        if (!proj.key) continue;
        try {
          const validKey = assertValidProjectKey(proj.key);
          out.push({
            id: proj.id,
            key: validKey,
            name: proj.name?.trim() || validKey
          });
        } catch {
          // Skip non-standard project keys
        }
      }
      return out;
    } catch (err) {
      if (err instanceof PermissionDeniedError) throw err;
      return [];
    }
  }

  async postIssueComment(
    issueKey: string,
    adfDoc: Record<string, unknown>
  ): Promise<JiraCommentPostResult> {
    const validKey = assertValidIssueKey(issueKey);
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${validKey}/comment`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ body: adfDoc })
      }
    );
    if (response.status === 401 || response.status === 403) {
      throw new PermissionDeniedError(
        `User lacks Jira ADD_COMMENTS access on ${validKey} (HTTP ${response.status}).`
      );
    }
    if (!response.ok) {
      return {
        posted: false,
        reason: `Jira comment POST returned HTTP ${response.status}`
      };
    }
    const data = (await response.json()) as { id?: string; self?: string };
    return {
      posted: true,
      comment_id: data.id,
      comment_url: data.self
    };
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    const validKey = assertValidIssueKey(issueKey);
    const neighbors: GraphNeighbor[] = [];
    const confluencePageIds = new Set<string>();
    const seenNeighborKeys = new Set<string>([validKey]);

    let summary = '';
    let status = 'To Do';
    let numericIssueId: string | undefined;
    let numericProjectId: string | undefined;
    let acceptanceCriteria: AcceptanceCriterion[] = [];
    let twgUsed = false;
    let twgFallbackReason: string | undefined;

    // 1. Fetch primary issue via api.asUser() (respects per-issue Jira ACLs and provides numeric issue/project ids for TWG ARI)
    try {
      const jiraRes = await api.asUser().requestJira(
        route`/rest/api/3/issue/${validKey}?fields=summary,status,description,issuelinks,subtasks,parent,assignee,project`,
        { headers: { Accept: 'application/json' } }
      );
      if (jiraRes.status === 401 || jiraRes.status === 403) {
        throw new PermissionDeniedError(`User lacks Jira access to ${validKey} (HTTP ${jiraRes.status}).`);
      }
      if (jiraRes.ok) {
        const issue = (await jiraRes.json()) as {
          id?: string;
          fields?: {
            summary?: string;
            status?: { name?: string };
            description?: unknown;
            project?: { id?: string; key?: string };
            assignee?: { accountId?: string; displayName?: string };
            parent?: { key?: string; fields?: { summary?: string } };
            subtasks?: Array<{ key?: string; fields?: { summary?: string } }>;
            issuelinks?: Array<{
              type?: { inward?: string; outward?: string };
              inwardIssue?: { key?: string; fields?: { summary?: string } };
              outwardIssue?: { key?: string; fields?: { summary?: string } };
            }>;
          };
        };

        numericIssueId = issue.id;
        numericProjectId = issue.fields?.project?.id;
        summary = issue.fields?.summary || '';
        status = issue.fields?.status?.name || status;
        const rawDesc = issue.fields?.description;
        acceptanceCriteria = extractAcceptanceCriteria(rawDesc);
        if (acceptanceCriteria.length === 0 && rawDesc) {
          const flat = flattenAdfToText(rawDesc).trim();
          if (flat) {
            acceptanceCriteria = [{ id: 'AC-1', text: flat.slice(0, 200), required: true }];
          }
        }

        if (issue.fields?.assignee?.accountId && !seenNeighborKeys.has(issue.fields.assignee.accountId)) {
          seenNeighborKeys.add(issue.fields.assignee.accountId);
          neighbors.push({
            key: issue.fields.assignee.accountId,
            type: 'user',
            relation: 'assignee',
            hop: 1,
            title: issue.fields.assignee.displayName ?? 'Assignee',
            source: 'jira_rest_fallback'
          });
        }

        const hop1IssueKeys: string[] = [];
        for (const link of issue.fields?.issuelinks ?? []) {
          const target = link.outwardIssue ?? link.inwardIssue;
          const rel = link.outwardIssue
            ? link.type?.outward ?? 'relates_to'
            : link.type?.inward ?? 'related_from';
          if (target?.key && !seenNeighborKeys.has(target.key)) {
            seenNeighborKeys.add(target.key);
            hop1IssueKeys.push(target.key);
            neighbors.push({
              key: target.key,
              type: 'jira_issue',
              relation: rel,
              hop: 1,
              title: target.fields?.summary ?? target.key,
              source: 'jira_rest_fallback'
            });
          }
        }

        if (issue.fields?.parent?.key && !seenNeighborKeys.has(issue.fields.parent.key)) {
          seenNeighborKeys.add(issue.fields.parent.key);
          neighbors.push({
            key: issue.fields.parent.key,
            type: 'jira_issue',
            relation: 'parent_epic',
            hop: 1,
            title: issue.fields.parent.fields?.summary ?? issue.fields.parent.key,
            source: 'jira_rest_fallback'
          });
        }

        for (const sub of issue.fields?.subtasks ?? []) {
          if (sub.key && !seenNeighborKeys.has(sub.key)) {
            seenNeighborKeys.add(sub.key);
            neighbors.push({
              key: sub.key,
              type: 'jira_issue',
              relation: 'subtask',
              hop: 1,
              title: sub.fields?.summary ?? sub.key,
              source: 'jira_rest_fallback'
            });
          }
        }

        // 2-hop expansion on up to 3 primary linked issues via api.asUser()
        for (const h1Key of hop1IssueKeys.slice(0, 3)) {
          try {
            const h2Res = await api.asUser().requestJira(
              route`/rest/api/3/issue/${h1Key}?fields=summary,issuelinks`,
              { headers: { Accept: 'application/json' } }
            );
            if (!h2Res.ok) continue;
            const h2Issue = (await h2Res.json()) as {
              fields?: {
                issuelinks?: Array<{
                  type?: { inward?: string; outward?: string };
                  inwardIssue?: { key?: string; fields?: { summary?: string } };
                  outwardIssue?: { key?: string; fields?: { summary?: string } };
                }>;
              };
            };
            for (const link of h2Issue.fields?.issuelinks ?? []) {
              const target = link.outwardIssue ?? link.inwardIssue;
              if (target?.key && !seenNeighborKeys.has(target.key)) {
                seenNeighborKeys.add(target.key);
                neighbors.push({
                  key: target.key,
                  type: 'jira_issue',
                  relation: `via_${h1Key}`,
                  hop: 2,
                  title: target.fields?.summary ?? target.key,
                  source: 'jira_rest_fallback'
                });
              }
            }
          } catch {
            // Non-fatal 2-hop lookup
          }
        }
      }
    } catch (err) {
      if (err instanceof PermissionDeniedError) throw err;
      console.warn('[SyncMind][JiraREST]', JSON.stringify({ issueKey: validKey, error: err instanceof Error ? err.message : String(err) }));
    }

    // 2. Remote links for Confluence ADR pages via api.asUser()
    try {
      const rlRes = await api.asUser().requestJira(
        route`/rest/api/3/issue/${validKey}/remotelink`,
        { headers: { Accept: 'application/json' } }
      );
      if (rlRes.ok) {
        const remoteLinks = (await rlRes.json()) as Array<{
          object?: { url?: string; title?: string };
        }>;
        for (const rl of remoteLinks) {
          const url = rl.object?.url ?? '';
          const pageId = parseConfluencePageIdFromUrl(url);
          if (pageId && !seenNeighborKeys.has(pageId)) {
            seenNeighborKeys.add(pageId);
            confluencePageIds.add(pageId);
            neighbors.push({
              key: pageId,
              type: 'confluence_page',
              relation: 'confluence_adr',
              hop: 1,
              title: rl.object?.title ?? `Confluence #${pageId}`,
              source: 'jira_rest_fallback'
            });
          }
        }
      }
    } catch {
      // Non-fatal
    }

    // 3. Query Teamwork Graph using valid ARI-keyed Curated Queries (jiraSpaceWorkItems)
    const cloudId = resolveCloudIdSafe();
    if (cloudId && numericProjectId) {
      try {
        const spaceAri = `ari:cloud:jira:${cloudId}:project/${numericProjectId}`;
        const twgRes = await api.asUser().requestTeamworkGraph(TWG_SPACE_WORK_ITEMS_QUERY, {
          spaceAri,
          first: 15
        });
        if (twgRes.ok) {
          const twgJson = (await twgRes.json()) as {
            data?: {
              jiraSpaceWorkItems?: {
                edges?: Array<{
                  node?: {
                    id?: string;
                    key?: string;
                    summary?: string;
                    webUrl?: string;
                    status?: { name?: string };
                    assignee?: { name?: string };
                  } | null;
                }>;
              } | null;
            };
            errors?: Array<{ message?: string }>;
          };
          const edges = twgJson?.data?.jiraSpaceWorkItems?.edges ?? [];
          if (!twgJson.errors?.length && twgJson?.data?.jiraSpaceWorkItems) {
            twgUsed = true;
            for (const edge of edges) {
              const node = edge?.node;
              if (!node) continue;
              const nodeKey = node.key?.toUpperCase() || parseIssueKeyFromWebUrl(node.webUrl);
              if (nodeKey === validKey || (numericIssueId && node.id?.endsWith(`/issue/${numericIssueId}`))) {
                summary = summary || node.summary || '';
                status = node.status?.name || status;
                if (node.assignee?.name) {
                  const existingUser = neighbors.find((n) => n.type === 'user');
                  if (existingUser) {
                    existingUser.source = 'twg';
                  }
                }
                continue;
              }

              if (nodeKey) {
                const existingNeighbor = neighbors.find((n) => n.key === nodeKey);
                if (existingNeighbor) {
                  existingNeighbor.source = 'twg';
                } else if (!seenNeighborKeys.has(nodeKey) && neighbors.length < 18) {
                  seenNeighborKeys.add(nodeKey);
                  neighbors.push({
                    key: nodeKey,
                    type: 'jira_issue',
                    relation: 'same_space_twg',
                    hop: 2,
                    title: node.summary ?? nodeKey,
                    source: 'twg'
                  });
                }
              }
            }
          } else {
            twgFallbackReason = twgJson?.errors?.[0]?.message ?? 'TWG jiraSpaceWorkItems returned empty';
          }
        } else {
          twgFallbackReason = `TWG HTTP ${twgRes.status}`;
        }
      } catch (err) {
        twgFallbackReason = err instanceof Error ? err.message : String(err);
      }
    } else {
      twgFallbackReason = 'Missing cloudId or numeric project.id for TWG ARI lookup; using Jira REST fallback';
    }

    // 4. Enrich linked Confluence ADR contributors via TWG Curated Query if cloudId + pageId exist
    const firstPageId = Array.from(confluencePageIds)[0];
    let contribStatus: string | undefined;
    if (cloudId && firstPageId) {
      try {
        const pageAri = `ari:cloud:confluence:${cloudId}:page/${firstPageId}`;
        const contribRes = await api.asUser().requestTeamworkGraph(TWG_PAGE_CONTRIBUTORS_QUERY, { pageAri });
        contribStatus = `HTTP ${contribRes.status}`;
        if (contribRes.ok) {
          const contribJson = (await contribRes.json()) as {
            data?: {
              confluencePageContributors?: {
                edges?: Array<{ node?: { id?: string; accountId?: string; name?: string } }>;
              };
            };
          };
          const edges = contribJson?.data?.confluencePageContributors?.edges ?? [];
          if (edges.length > 0) {
            twgUsed = true;
            twgFallbackReason = undefined;
          }
          for (const edge of edges) {
            const uid = edge.node?.accountId ?? edge.node?.id;
            if (uid && !seenNeighborKeys.has(uid)) {
              seenNeighborKeys.add(uid);
              neighbors.push({
                key: uid,
                type: 'user',
                relation: `adr_${firstPageId}_author`,
                hop: 2,
                title: edge.node?.name ?? 'ADR Contributor',
                source: 'twg'
              });
            }
          }
        }
      } catch (err) {
        contribStatus = `err:${err instanceof Error ? err.message : String(err)}`;
      }
    }

    console.info(
      '[SyncMind][TWG]',
      JSON.stringify({
        issueKey: validKey,
        cloudIdPresent: Boolean(cloudId),
        numericIssueId: numericIssueId ?? null,
        twgUsed,
        twgFallbackReason: twgUsed ? null : twgFallbackReason ?? null,
        contribStatus: contribStatus ?? null,
        neighborCount: neighbors.length,
        confluencePages: Array.from(confluencePageIds)
      })
    );

    return {
      issue_key: validKey,
      summary,
      status,
      acceptance_criteria: acceptanceCriteria,
      neighbors: neighbors.slice(0, 24),
      confluence_page_ids: Array.from(confluencePageIds),
      twg_used: twgUsed,
      twg_fallback_reason: twgUsed ? undefined : twgFallbackReason
    };
  }

  async readConfluencePageProperty<T = unknown>(
    pageId: string,
    key: string,
    options: { authMode?: AuthMode; failOnForbidden?: boolean } = {}
  ): Promise<ConfluencePropertyReadResult<T>> {
    const validId = assertValidPageId(pageId);
    const client = selectConfluenceClient(options.authMode);

    try {
      const pageSummary = await this.fetchConfluencePageSummary(validId, options);
      if (!pageSummary.installed) {
        return {
          installed: false,
          degraded: true,
          page_id: validId,
          reason: pageSummary.reason
        };
      }

      const propRes = await client.requestConfluence(
        route`/wiki/api/v2/pages/${validId}/properties?key=${key}`,
        { headers: { Accept: 'application/json' } }
      );
      if (options.failOnForbidden && (propRes.status === 401 || propRes.status === 403)) {
        throw new PermissionDeniedError(`User lacks Confluence property access on page ${validId}.`);
      }
      if (!propRes.ok) {
        return {
          installed: propRes.status !== 404 && propRes.status !== 410,
          degraded: true,
          page_id: validId,
          page_version: pageSummary.version,
          page_title: pageSummary.title,
          reason: `Confluence property read returned HTTP ${propRes.status}`
        };
      }

      const data = (await propRes.json()) as {
        results?: Array<{ id?: string; version?: { number?: number }; value?: T }>;
      };
      const first = data.results?.[0];
      return {
        installed: true,
        degraded: pageSummary.degraded,
        page_id: validId,
        page_version: pageSummary.version,
        page_title: pageSummary.title,
        prop_id: first?.id,
        prop_version: first?.version?.number,
        value: first?.value
      };
    } catch (err) {
      if (err instanceof PermissionDeniedError) throw err;
      return {
        installed: !isConfluenceMissingError(err),
        degraded: true,
        page_id: validId,
        reason: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async upsertConfluencePageProperty(
    pageId: string,
    key: string,
    value: unknown,
    options: { authMode?: AuthMode } = {}
  ): Promise<ConfluenceSyncResult> {
    const validId = assertValidPageId(pageId);
    const client = selectConfluenceClient(options.authMode);
    try {
      const getRes = await client.requestConfluence(
        route`/wiki/api/v2/pages/${validId}/properties?key=${key}`,
        { headers: { Accept: 'application/json' } }
      );

      if (getRes.status === 404 || getRes.status === 410) {
        return {
          installed: false,
          degraded: true,
          page_id: validId,
          reason: `Confluence unavailable or page ${validId} missing (HTTP ${getRes.status})`
        };
      }

      if (!getRes.ok) {
        return {
          installed: true,
          degraded: true,
          page_id: validId,
          reason: `Confluence property read returned HTTP ${getRes.status}`
        };
      }

      const existing = (await getRes.json()) as {
        results?: Array<{ id?: string; version?: { number?: number } }>;
      };
      const existingProp = existing.results?.[0];

      if (existingProp?.id) {
        const nextPropVersion = (existingProp.version?.number ?? 1) + 1;
        const putRes = await client.requestConfluence(
          route`/wiki/api/v2/pages/${validId}/properties/${existingProp.id}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              key,
              value,
              version: { number: nextPropVersion, message: `SyncMind ${key} update` }
            })
          }
        );
        return {
          installed: true,
          degraded: !putRes.ok,
          page_id: validId,
          reason: putRes.ok ? undefined : `PUT property HTTP ${putRes.status}`
        };
      }

      const postRes = await client.requestConfluence(
        route`/wiki/api/v2/pages/${validId}/properties`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            key,
            value
          })
        }
      );
      return {
        installed: true,
        degraded: !postRes.ok,
        page_id: validId,
        reason: postRes.ok ? undefined : `POST property HTTP ${postRes.status}`
      };
    } catch (err) {
      return {
        installed: !isConfluenceMissingError(err),
        degraded: true,
        page_id: validId,
        reason: err instanceof Error ? err.message : String(err)
      };
    }
  }

  /**
   * Updates the `syncmind-spec-meta` Confluence Content Property without touching page XML.
   * Degrades gracefully when Confluence is not installed on the site.
   */
  async syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    options: { authMode?: AuthMode } = {}
  ): Promise<ConfluenceSyncResult> {
    const res = await this.upsertConfluencePageProperty(
      meta.page_id,
      'syncmind-spec-meta',
      meta,
      options
    );
    return {
      ...res,
      version: meta.version,
      title: meta.title
    };
  }

  async fetchConfluencePageSummary(
    pageId: string,
    options: { authMode?: AuthMode; failOnForbidden?: boolean } = {}
  ): Promise<ConfluenceSyncResult> {
    const validId = assertValidPageId(pageId);
    const client = selectConfluenceClient(options.authMode);
    try {
      const res = await client.requestConfluence(
        route`/wiki/api/v2/pages/${validId}`,
        { headers: { Accept: 'application/json' } }
      );
      if (options.failOnForbidden && (res.status === 401 || res.status === 403)) {
        throw new PermissionDeniedError(`User lacks Confluence read permission for page ${validId}.`);
      }
      if (!res.ok) {
        return {
          installed: res.status !== 404 && res.status !== 410,
          degraded: true,
          page_id: validId,
          reason: `Confluence page fetch HTTP ${res.status}`
        };
      }
      const data = (await res.json()) as {
        title?: string;
        version?: { number?: number };
      };
      return {
        installed: true,
        degraded: false,
        page_id: validId,
        title: data.title ?? `Confluence #${validId}`,
        version: data.version?.number ?? 1
      };
    } catch (err) {
      if (err instanceof PermissionDeniedError) throw err;
      return {
        installed: !isConfluenceMissingError(err),
        degraded: true,
        page_id: validId,
        reason: err instanceof Error ? err.message : String(err)
      };
    }
  }
}
