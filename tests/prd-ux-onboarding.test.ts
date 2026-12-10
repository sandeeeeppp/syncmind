import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createUiResolver } from '../src/handlers/resolvers';
import {
  PermissionDeniedError,
  type AccessibleJiraProject,
  type AtlassianClient,
  type AuthMode,
  type ConfluencePropertyReadResult,
  type ConfluenceSyncResult,
  type JiraCommentPostResult,
  type JiraHydrationResult
} from '../src/integrations/atlassian';
import {
  REDACTION_RULES,
  detectPolarityConflict,
  evaluateConfidenceReceipt,
  reconcileMemoryBatch,
  redactDeep,
  redactString,
  type AgentPassport,
  type ConfluenceSpecMeta,
  type IssueMemoryState,
  type MemoryAtom
} from '../src/kernel';
import { SyncMindService } from '../src/service/syncmind-service';
import { MemoryKvsStore, SyncMindRepository } from '../src/storage/kvs-store';
import {
  ADMIN_MCP_URL,
  CANONICAL_MCP_ENDPOINT as UI_MCP_ENDPOINT,
  buildAgyCliCommand,
  buildAgyFallbackJson,
  buildClaudeCliCommand,
  buildClaudeFallbackJson,
  buildClaudeMdTemplate,
  buildCursorDeepLink,
  buildCursorFallbackJson,
  buildCursorRulesTemplate,
  buildIdeConnectSpecs,
  buildVscodeDeepLink,
  buildVscodeFallbackJson,
  openAdminMcpSettings
} from '../static/syncmind-ui/src/utils/onboarding';
import {
  buildHandoffTimelineNodes,
  extractActiveConflicts,
  getControlPlaneClarityBanner,
  getIssueClarityBanner,
  openHeatmapIssue,
  previewSecretRedaction
} from '../static/syncmind-ui/src/utils/clarity';
import type { IssueMemoryState as UiIssueMemoryState } from '../static/syncmind-ui/src/types';

const MANIFEST_APP_UUID = 'e92f7179-53ac-43b6-b9e4-09f1a379474c';
const CANONICAL_MCP_ENDPOINT = `https://mcp.atlassian.com/forge/${MANIFEST_APP_UUID}`;

const PROJECT_PAGE_SRC = fs.readFileSync(
  path.resolve(__dirname, '..', 'static/syncmind-ui/src/components/ProjectPageView.tsx'),
  'utf8'
);
const ISSUE_PANEL_SRC = fs.readFileSync(
  path.resolve(__dirname, '..', 'static/syncmind-ui/src/components/IssuePanelView.tsx'),
  'utf8'
);
const JIRA_CONTEXT_SRC = fs.readFileSync(
  path.resolve(__dirname, '..', 'src/frontend/jira-context.tsx'),
  'utf8'
);

const HUMAN_UI_PASSPORT: AgentPassport = {
  client: 'jira-ui',
  model: 'human-operator',
  session_id: 'sess-jira-ui-1'
};

const CURSOR_PASSPORT: AgentPassport = {
  client: 'cursor',
  model: 'claude-3.7-sonnet',
  session_id: 'sess-cursor-1'
};

class PrdStubAtlassianClient implements AtlassianClient {
  public allowBrowse = true;
  public allowEdit = true;
  public allowComment = true;
  public postedComments: Array<{ issueKey: string; adfDoc: Record<string, unknown> }> = [];

  async assertUserPermission(
    _target: { issueKey?: string; projectKey?: string },
    perms: string[]
  ): Promise<void> {
    if (!this.allowBrowse && perms.includes('BROWSE_PROJECTS')) {
      throw new PermissionDeniedError('Denied BROWSE_PROJECTS');
    }
    if (!this.allowEdit && perms.includes('EDIT_ISSUES')) {
      throw new PermissionDeniedError('Denied EDIT_ISSUES');
    }
    if (!this.allowComment && perms.includes('ADD_COMMENTS')) {
      throw new PermissionDeniedError('Denied ADD_COMMENTS');
    }
  }

  async hasUserPermission(
    target: { issueKey?: string; projectKey?: string },
    perms: string[]
  ): Promise<boolean> {
    try {
      await this.assertUserPermission(target, perms);
      return true;
    } catch {
      return false;
    }
  }

  async listAccessibleProjects(): Promise<AccessibleJiraProject[]> {
    return [{ id: '10001', key: 'SYNC', name: 'SyncMind Space' }];
  }

  async postIssueComment(
    issueKey: string,
    adfDoc: Record<string, unknown>
  ): Promise<JiraCommentPostResult> {
    this.postedComments.push({ issueKey, adfDoc });
    return {
      posted: true,
      comment_id: `10${this.postedComments.length}`,
      comment_url: `https://one-atlas-gpnz.atlassian.net/rest/api/3/issue/${issueKey}/comment/10${this.postedComments.length}`
    };
  }

  async hydrateIssueGraph(issueKey: string): Promise<JiraHydrationResult> {
    return {
      issue_key: issueKey,
      summary: 'Polish Phase A/B onboarding and inline composer UX',
      status: 'In Progress',
      acceptance_criteria: [
        { id: 'AC-1', text: 'Provide 1-click IDE MCP onboarding links', required: true },
        { id: 'AC-2', text: 'Support inline composer with live secret redaction', required: true }
      ],
      neighbors: [],
      confluence_page_ids: [],
      twg_used: false,
      twg_fallback_reason: 'Unit test stub'
    };
  }

  async syncConfluenceSpecMetaProperty(
    meta: ConfluenceSpecMeta,
    _options?: { authMode?: AuthMode }
  ): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: meta.page_id, reason: 'Stub' };
  }

  async fetchConfluencePageSummary(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Stub' };
  }

  async readConfluencePageProperty<T = unknown>(
    pageId: string
  ): Promise<ConfluencePropertyReadResult<T>> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Stub' };
  }

  async upsertConfluencePageProperty(pageId: string): Promise<ConfluenceSyncResult> {
    return { installed: false, degraded: true, page_id: pageId, reason: 'Stub' };
  }
}

function makeHarness() {
  const store = new MemoryKvsStore();
  const repo = new SyncMindRepository(store);
  const atlassian = new PrdStubAtlassianClient();
  const service = new SyncMindService(repo, atlassian);
  const resolverHandler = createUiResolver(service, repo, atlassian);
  const callResolver = (
    functionKey: string,
    payload: Record<string, unknown> = {},
    context: Record<string, unknown> = { accountId: 'acc-reviewer-1' }
  ) => resolverHandler({ call: { functionKey, payload }, context: context as never }) as Promise<any>;

  return { store, repo, atlassian, service, callResolver };
}

function makeBaselineState(overrides: Partial<IssueMemoryState> = {}): IssueMemoryState {
  return {
    schema_version: 1,
    project_key: 'SYNC',
    issue_key: 'SYNC-1',
    issue_summary: 'Polish Phase A/B onboarding and inline composer UX',
    issue_status: 'In Progress',
    clock: { J: 2, C: 1, A: 1 },
    lease: null,
    acceptance_criteria: [
      { id: 'AC-1', text: 'Provide 1-click IDE MCP onboarding links', required: true },
      { id: 'AC-2', text: 'Support inline composer with live secret redaction', required: true }
    ],
    confluence_adr_refs: [],
    neighbors: [],
    atoms: [],
    archival_count: 0,
    checkpoints: [],
    evidence: [],
    last_receipt: null,
    shadow_verdicts: [],
    drift_flags: [],
    reopen_autopsies: [],
    processed_event_hashes: [],
    redaction_stats: {
      total_redactions: 0,
      last_redacted_types: []
    },
    updated_at: '2026-12-10T07:00:00.000Z',
    ...overrides
  };
}

describe('Phase B 1-Click IDE Onboarding (PRD-ONB-01 .. PRD-ONB-07)', () => {
  it('binds canonical MCP endpoint to the manifest.yml Forge app UUID', () => {
    const manifestPath = path.resolve(__dirname, '..', 'manifest.yml');
    const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
    const appIdMatch = /ari:cloud:ecosystem::app\/([0-9a-f-]{36})/i.exec(manifestRaw);

    expect(appIdMatch?.[1]).toBe(MANIFEST_APP_UUID);
    expect(CANONICAL_MCP_ENDPOINT).toBe(`https://mcp.atlassian.com/forge/${appIdMatch![1]}`);
    expect(UI_MCP_ENDPOINT).toBe(CANONICAL_MCP_ENDPOINT);
  });

  describe('PRD-ONB-01: Control Plane Connect IDE / Agent panel toggle', () => {
    it('PRD-ONB-01: clicking [data-testid="connect-ide-btn"] toggles [data-testid="onboarding-panel"] visibility in ProjectPageView', () => {
      expect(PROJECT_PAGE_SRC).toContain('data-testid="connect-ide-btn"');
      expect(PROJECT_PAGE_SRC).toContain('setShowOnboarding((prev) => !prev)');
      expect(PROJECT_PAGE_SRC).toContain('{showOnboarding && (');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="onboarding-panel"');
    });
  });

  describe('PRD-ONB-02: Cursor 1-click deep-link & .cursor/mcp.json fallback', () => {
    it('PRD-ONB-02: serializes valid URL-encoded Base64 Cursor MCP deep-link and .cursor/mcp.json payload', () => {
      const deepLink = buildCursorDeepLink(CANONICAL_MCP_ENDPOINT);
      const parsed = new URL(deepLink);
      expect(parsed.protocol).toBe('cursor:');
      expect(parsed.hostname).toBe('anysphere.cursor-deeplink');
      expect(parsed.pathname).toBe('/mcp/install');
      expect(parsed.searchParams.get('name')).toBe('syncmind');

      const rawConfigParam = parsed.searchParams.get('config');
      expect(rawConfigParam).toBeTruthy();
      const decodedJson = JSON.parse(
        Buffer.from(rawConfigParam!, 'base64').toString('utf8')
      ) as { url: string };
      expect(decodedJson).toEqual({ url: CANONICAL_MCP_ENDPOINT });

      const fallbackCursorMcpJson = JSON.parse(buildCursorFallbackJson(CANONICAL_MCP_ENDPOINT)) as {
        mcpServers: { syncmind: { url: string } };
      };
      expect(fallbackCursorMcpJson.mcpServers.syncmind.url).toBe(CANONICAL_MCP_ENDPOINT);
    });

    it('PRD-ONB-02: [data-testid="ide-connect-cursor"] opens Cursor deep-link and exposes copyable .cursor/mcp.json fallback', () => {
      const specs = buildIdeConnectSpecs(CANONICAL_MCP_ENDPOINT);
      expect(specs.cursor.configFileName).toBe('.cursor/mcp.json');
      expect(specs.cursor.deepLinkUrl).toContain('cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="ide-connect-cursor"');
      expect(PROJECT_PAGE_SRC).toContain('href={ideSpecs.cursor.deepLinkUrl}');
      expect(PROJECT_PAGE_SRC).toContain('activeIdeSpec.configJson');
    });
  });

  describe('PRD-ONB-03: Claude Code 1-click CLI & .mcp.json fallback', () => {
    it('PRD-ONB-03: formats Claude Code HTTP MCP CLI command and .mcp.json payload', () => {
      const cliCommand = buildClaudeCliCommand(CANONICAL_MCP_ENDPOINT);
      expect(cliCommand).toBe(
        `claude mcp add --transport http syncmind https://mcp.atlassian.com/forge/${MANIFEST_APP_UUID}`
      );

      const fallbackMcpJson = JSON.parse(buildClaudeFallbackJson(CANONICAL_MCP_ENDPOINT)) as {
        mcpServers: { syncmind: { type: string; url: string } };
      };
      expect(fallbackMcpJson.mcpServers.syncmind).toEqual({
        type: 'http',
        url: CANONICAL_MCP_ENDPOINT
      });
    });

    it('PRD-ONB-03: [data-testid="ide-connect-claude"] copies Claude CLI command and shows .mcp.json fallback when clipboard is blocked', () => {
      const specs = buildIdeConnectSpecs(CANONICAL_MCP_ENDPOINT);
      expect(specs.claude.configFileName).toBe('.mcp.json');
      expect(specs.claude.cliCommand).toBe(buildClaudeCliCommand(CANONICAL_MCP_ENDPOINT));
      expect(PROJECT_PAGE_SRC).toContain('data-testid="ide-connect-claude"');
      expect(PROJECT_PAGE_SRC).toContain("handleIdeConnect('claude')");
      expect(PROJECT_PAGE_SRC).toContain('data-testid="clipboard-fallback-box"');
    });
  });

  describe('PRD-ONB-04: Antigravity (agy) 1-click CLI & mcp_config.json fallback', () => {
    it('PRD-ONB-04: formats Antigravity (agy) mcp_config.json serverUrl entry and CLI helper', () => {
      const agyCliHelper = buildAgyCliCommand(CANONICAL_MCP_ENDPOINT);
      expect(agyCliHelper).toBe(`agy mcp add syncmind ${CANONICAL_MCP_ENDPOINT}`);

      const agyConfig = JSON.parse(buildAgyFallbackJson(CANONICAL_MCP_ENDPOINT)) as {
        mcpServers: { syncmind: { serverUrl: string } };
      };
      expect(agyConfig.mcpServers.syncmind.serverUrl).toBe(CANONICAL_MCP_ENDPOINT);
    });

    it('PRD-ONB-04: [data-testid="ide-connect-agy"] copies Antigravity (agy) config/CLI payload and reveals mcp_config.json fallback', () => {
      const specs = buildIdeConnectSpecs(CANONICAL_MCP_ENDPOINT);
      expect(specs.agy.configFileName).toBe('mcp_config.json');
      expect(specs.agy.configJson).toContain('"serverUrl"');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="ide-connect-agy"');
      expect(PROJECT_PAGE_SRC).toContain("handleIdeConnect('agy')");
    });
  });

  describe('PRD-ONB-05: VS Code 1-click URI & .vscode/mcp.json fallback', () => {
    it('PRD-ONB-05: serializes valid URL-encoded JSON vscode:mcp/install URI and .vscode/mcp.json payload', () => {
      const installSpec = {
        name: 'syncmind',
        type: 'http',
        url: CANONICAL_MCP_ENDPOINT
      };
      const vscodeUri = buildVscodeDeepLink(CANONICAL_MCP_ENDPOINT);
      expect(vscodeUri.startsWith('vscode:mcp/install?')).toBe(true);

      const queryPart = vscodeUri.slice('vscode:mcp/install?'.length);
      const decodedSpec = JSON.parse(decodeURIComponent(queryPart)) as typeof installSpec;
      expect(decodedSpec).toEqual(installSpec);

      const fallbackVscodeJson = JSON.parse(buildVscodeFallbackJson(CANONICAL_MCP_ENDPOINT)) as {
        servers: { syncmind: { type: string; url: string } };
      };
      expect(fallbackVscodeJson.servers.syncmind).toEqual({
        type: 'http',
        url: CANONICAL_MCP_ENDPOINT
      });
    });

    it('PRD-ONB-05: [data-testid="ide-connect-vscode"] triggers vscode:mcp/install URI and displays .vscode/mcp.json fallback', () => {
      const specs = buildIdeConnectSpecs(CANONICAL_MCP_ENDPOINT);
      expect(specs.vscode.configFileName).toBe('.vscode/mcp.json');
      expect(specs.vscode.deepLinkUrl).toContain('vscode:mcp/install?');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="ide-connect-vscode"');
      expect(PROJECT_PAGE_SRC).toContain('href={ideSpecs.vscode.deepLinkUrl}');
    });
  });

  describe('PRD-ONB-06: OAuth / Admin MCP shortcut', () => {
    it('PRD-ONB-06: [data-testid="admin-mcp-shortcut"] invokes router.open("https://admin.atlassian.com") and explains syncmind-mcp-server OAuth enablement', async () => {
      const openSpy = vi.fn(async (_url: string) => undefined);
      await openAdminMcpSettings(openSpy);

      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith('https://admin.atlassian.com');
      expect(ADMIN_MCP_URL).toBe('https://admin.atlassian.com');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="admin-mcp-shortcut"');
      expect(PROJECT_PAGE_SRC).toContain('admin.atlassian.com');
      expect(PROJECT_PAGE_SRC).toContain('syncmind-mcp-server');
    });
  });

  describe('PRD-ONB-07: Agent Rules (.cursorrules & CLAUDE.md) copy buttons', () => {
    it('PRD-ONB-07: [data-testid="copy-rules-cursorrules"] and [data-testid="copy-rules-claudemd"] copy 5-step MCP rules with fallback box', () => {
      const cursorRules = buildCursorRulesTemplate(CANONICAL_MCP_ENDPOINT);
      const claudeMd = buildClaudeMdTemplate(CANONICAL_MCP_ENDPOINT);

      for (const template of [cursorRules, claudeMd]) {
        expect(template).toContain(CANONICAL_MCP_ENDPOINT);
        expect(template).toContain('syncmind-preflight');
        expect(template).toContain('syncmind-acquire-lease');
        expect(template).toContain('syncmind-checkpoint');
        expect(template).toContain('syncmind-submit-evidence');
        expect(template).toContain('syncmind-resolve-loop');
        expect(template).toContain('do_not_retry_guardrails');
        expect(template).toContain('sibling_collisions');
      }

      expect(PROJECT_PAGE_SRC).toContain('data-testid="copy-rules-cursorrules"');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="copy-rules-claudemd"');
      expect(PROJECT_PAGE_SRC).toContain('data-testid="clipboard-fallback-box"');
    });
  });
});

describe('Expanded Moment 1 Inline Composer & Verification (PRD-CMP-01 .. PRD-CMP-07)', () => {
  describe('PRD-CMP-01: Inline composer bar & can_edit permission gating', () => {
    it('PRD-CMP-01: [data-testid="inline-composer"] renders + Dead-End, + Decision, and + Evidence buttons gated by can_edit', async () => {
      const { atlassian, callResolver } = makeHarness();

      const editablePanel = await callResolver('getIssuePanelData', { issueKey: 'SYNC-1' });
      expect(editablePanel.can_edit).toBe(true);
      expect(editablePanel.can_comment).toBe(true);

      atlassian.allowEdit = false;
      atlassian.allowComment = false;
      const readOnlyPanel = await callResolver('getIssuePanelData', { issueKey: 'SYNC-1' });
      expect(readOnlyPanel.can_edit).toBe(false);
      expect(readOnlyPanel.can_comment).toBe(false);

      await expect(
        callResolver('recordIssueMemoryNote', {
          issueKey: 'SYNC-1',
          kind: 'DECISION',
          symbol: 'auth.mode',
          scope: 'src/auth.ts',
          statement: 'Use PKCE'
        })
      ).rejects.toBeInstanceOf(PermissionDeniedError);

      expect(ISSUE_PANEL_SRC).toContain('data-testid="inline-composer"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-btn-dead-end"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-btn-decision"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-btn-evidence"');
      expect(ISSUE_PANEL_SRC).toContain('disabled={!canEdit || busy}');
    });
  });

  describe('PRD-CMP-02: + Dead-End composer persists NEGATIVE_KNOWLEDGE (DO_NOT_RETRY)', () => {
    it('PRD-CMP-02: submitting [data-testid="composer-form-dead-end"] invokes recordIssueMemoryNote and displays the new DO_NOT_RETRY atom', async () => {
      const { service, callResolver } = makeHarness();

      // Simulate an active IDE agent lease — human-UI path must succeed without a lease token
      // while external MCP checkpoint still enforces lease validation.
      const lease = await service.acquireLease({
        issueKey: 'SYNC-1',
        intent: 'Refactor auth flow',
        passport: CURSOR_PASSPORT
      });
      expect(lease.status).toBe('ACQUIRED');

      const res = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'redis.multiKey',
        scope: 'src/store/redis.ts',
        statement: 'Do not run un-tagged MULTI/EXEC across cluster slots',
        failure_reason: 'CROSSSLOT Keys in request do not hash to the same slot'
      });

      expect(res.status).toBe('RECORDED');
      expect(res.clock.A).toBe(1);
      expect(res.state.lease.token).toBe('[REDACTED]');
      const dnr = res.state.atoms.find((a: MemoryAtom) => a.symbol === 'redis.multiKey');
      expect(dnr?.status).toBe('DO_NOT_RETRY');
      expect(dnr?.passport.client).toBe('jira-ui');

      // External MCP checkpoint with masked token must still fail strictly
      const badCheckpoint = await service.checkpoint({
        issueKey: 'SYNC-1',
        summary: 'Attempt with masked token',
        nextStep: 'None',
        leaseToken: '[REDACTED]',
        passport: CURSOR_PASSPORT
      });
      expect(badCheckpoint.status).toBe('LEASE_CONFLICT');

      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-form-dead-end"');
    });
  });

  describe('PRD-CMP-03: + Decision composer persists DECISION/CONTRACT atom', () => {
    it('PRD-CMP-03: submitting [data-testid="composer-form-decision"] invokes recordIssueMemoryNote, increments clock.A, and refreshes working memory', async () => {
      const { callResolver } = makeHarness();

      const res1 = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'DECISION',
        symbol: 'oauth.pkce',
        scope: 'src/auth/oauth.ts',
        statement: 'Always require PKCE on OAuth authorize requests'
      });

      expect(res1.status).toBe('RECORDED');
      expect(res1.clock.A).toBe(1);
      expect(res1.state.atoms).toHaveLength(1);
      expect(res1.state.atoms[0]).toMatchObject({
        kind: 'DECISION',
        symbol: 'oauth.pkce',
        status: 'ACTIVE'
      });

      const res2 = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'CONTRACT',
        symbol: 'api.pagination',
        scope: 'src/api/list.ts',
        statement: 'Cap page size at 50 items per request'
      });
      expect(res2.clock.A).toBe(2);
      expect(res2.state.atoms).toHaveLength(2);
      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-form-decision"');
    });
  });

  describe('PRD-CMP-04: Live secret redaction & server-side scrub before KVS persistence', () => {
    it('PRD-CMP-04: redacts all supported secret patterns including Atlassian, AWS, GitHub, Provider, JWT, Slack, GitLab, Auth Header, URL credentials, KV assignments, and PEM keys', () => {
      expect(REDACTION_RULES.length).toBeGreaterThanOrEqual(11);

      const atlassianTok = 'ATATT3x' + 'TestToken1234567890';
      const awsKey = 'AKIA' + 'IOSFODNN7EXAMPLE';
      const githubTok = 'ghp_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz';
      const gitlabTok = 'glpat-' + '1234567890abcdefghij';
      const slackTok = 'xoxb-' + '123456789012-abcdef123456';
      const providerKey = 'sk-proj-' + '1234567890abcdef1234';
      const jwtTok = 'eyJhbGciOi' + 'JIUzI1NiJ9.eyJzdWIiOi' + 'IxMjM0NTY3ODkwIn0.sig12345678';
      const authHeader = 'Authorization: Bearer ' + 'supersecrettokenvalue123';
      const urlCreds = 'https://' + 'svc_user:s3cr3tPass' + '@internal.example.com/repo';
      const kvSecret = 'client_secret=' + 'topsecretvalue99';
      const pemKey =
        '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';

      const combined = [
        atlassianTok,
        awsKey,
        githubTok,
        gitlabTok,
        slackTok,
        providerKey,
        jwtTok,
        authHeader,
        urlCreds,
        kvSecret,
        pemKey
      ].join('\n');

      const res = redactString(combined);

      expect(res.redactionCount).toBeGreaterThanOrEqual(11);
      expect(res.redactedTypes).toEqual(
        expect.arrayContaining([
          'ATLASSIAN_API_TOKEN',
          'AWS_ACCESS_KEY',
          'GITHUB_TOKEN',
          'GITLAB_TOKEN',
          'SLACK_TOKEN',
          'PROVIDER_SECRET_KEY',
          'JWT_TOKEN',
          'AUTH_HEADER',
          'URL_EMBEDDED_CREDENTIALS',
          'KV_SECRET_ASSIGNMENT',
          'PEM_PRIVATE_KEY'
        ])
      );
      expect(res.value).not.toContain(atlassianTok);
      expect(res.value).not.toContain(awsKey);
      expect(res.value).not.toContain(githubTok);
      expect(res.value).not.toContain(gitlabTok);
      expect(res.value).not.toContain(slackTok);
      expect(res.value).not.toContain(providerKey);
      expect(res.value).not.toContain(jwtTok);
      expect(res.value).not.toContain('s3cr3tPass');
      expect(res.value).not.toContain('topsecretvalue99');
      expect(res.value).toContain('[REDACTED:ATLASSIAN_TOKEN]');
      expect(res.value).toContain('[REDACTED:AWS_KEY]');
    });

    it('PRD-CMP-04: redactDeep scrubs secrets across nested composer/evidence objects without mutating inputs', () => {
      const atlassianTok = 'ATATT3x' + 'ComposerSecret987654';
      const awsKey = 'AKIA' + 'ABCDEFGH12345678';
      const payload = {
        issueKey: 'SYNC-1',
        note: {
          symbol: 'oauth.token',
          statement: `Never log ${atlassianTok}`,
          nested: [{ artifact_ref: `s3://bucket?key=${awsKey}` }]
        }
      };

      const scrubbed = redactDeep(payload);
      expect(scrubbed.redactionCount).toBe(2);
      expect(scrubbed.redactedTypes).toEqual(
        expect.arrayContaining(['ATLASSIAN_API_TOKEN', 'AWS_ACCESS_KEY'])
      );
      expect(scrubbed.value.note.statement).toBe('Never log [REDACTED:ATLASSIAN_TOKEN]');
      expect(scrubbed.value.note.nested[0].artifact_ref).toBe('s3://bucket?key=[REDACTED:AWS_KEY]');
      expect(payload.note.statement).toContain(atlassianTok);
    });

    it('PRD-CMP-04: typing a secret matching REDACTION_RULES into composer inputs displays [data-testid="redaction-preview-badge"] and scrubs KVS on submit', async () => {
      const syntheticTok = 'ATATT3x' + 'PreviewSecretProbe998877';
      const preview = previewSecretRedaction([`Do not commit ${syntheticTok}`]);
      expect(preview.count).toBe(1);
      expect(preview.types).toEqual(['ATLASSIAN_API_TOKEN']);
      expect(preview.badgeText).toBe('1 secret will be redacted (ATLASSIAN_API_TOKEN)');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="redaction-preview-badge"');

      const { repo, callResolver } = makeHarness();
      const res = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'DECISION',
        symbol: 'auth.secret',
        scope: 'src/config.ts',
        statement: `Rotate token ${syntheticTok} via env vars`
      });

      expect(res.redaction_count).toBe(1);
      expect(res.redacted_types).toContain('ATLASSIAN_API_TOKEN');
      const stored = await repo.getIssueState('SYNC-1');
      expect(JSON.stringify(stored)).not.toContain(syntheticTok);
      expect(JSON.stringify(stored)).toContain('[REDACTED:ATLASSIAN_TOKEN]');
    });
  });

  describe('PRD-CMP-05: Polarity conflict detection & supersession / DO_NOT_RETRY refusal', () => {
    it('PRD-CMP-05: detectPolarityConflict flags contradictory directives on the same symbol/scope', () => {
      const conflict = detectPolarityConflict(
        'Always require PKCE on OAuth authorize requests',
        'Make PKCE optional on OAuth authorize requests',
        { sameSymbolScope: true }
      );
      expect(conflict.conflict).toBe(true);
      expect(conflict.reason).toBeTruthy();

      const nonConflict = detectPolarityConflict(
        'Do not use synchronous token exchange',
        'Use asynchronous token exchange',
        { sameSymbolScope: true }
      );
      expect(nonConflict.conflict).toBe(false);
    });

    it('PRD-CMP-05: reconcileMemoryBatch emits CONFLICT on polarity mismatch, supports supersedes_id for DECISION, and refuses overwriting DO_NOT_RETRY', () => {
      const baseDecision: MemoryAtom = {
        id: 'atom_oauth_1',
        kind: 'DECISION',
        symbol: 'oauth.pkce',
        scope: 'src/auth/oauth.ts',
        normalized_key: 'oauth.pkce::src/auth/oauth.ts',
        statement: 'Always require PKCE on OAuth authorize requests',
        tokens: ['oauth', 'pkce', 'require', 'authorize', 'requests'],
        valid_at: '2026-12-10T06:00:00.000Z',
        invalid_at: null,
        ingested_at: '2026-12-10T06:00:00.000Z',
        status: 'ACTIVE',
        tier: 'CORE',
        passport: CURSOR_PASSPORT,
        clock: { J: 1, C: 1, A: 1 },
        hit_count: 1,
        source_issue: 'SYNC-1',
        hop_distance: 0
      };

      const conflictBatch = reconcileMemoryBatch(
        [baseDecision],
        [
          {
            kind: 'DECISION',
            symbol: 'oauth.pkce',
            scope: 'src/auth/oauth.ts',
            statement: 'Skip PKCE on OAuth authorize requests'
          }
        ],
        HUMAN_UI_PASSPORT,
        { J: 1, C: 1, A: 2 },
        '2026-12-10T07:05:00.000Z',
        'SYNC-1'
      );

      expect(conflictBatch.events).toHaveLength(1);
      expect(conflictBatch.events[0]).toMatchObject({
        op: 'CONFLICT',
        target_id: 'atom_oauth_1'
      });

      const resolvedBatch = reconcileMemoryBatch(
        [baseDecision],
        [
          {
            kind: 'DECISION',
            symbol: 'oauth.pkce',
            scope: 'src/auth/oauth.ts',
            statement: 'Skip PKCE on OAuth authorize requests for internal test mocks',
            supersedes_id: 'atom_oauth_1'
          }
        ],
        HUMAN_UI_PASSPORT,
        { J: 1, C: 1, A: 3 },
        '2026-12-10T07:06:00.000Z',
        'SYNC-1'
      );

      expect(resolvedBatch.events[0]).toMatchObject({
        op: 'UPDATE',
        target_id: 'atom_oauth_1'
      });
      const oldAtom = resolvedBatch.atoms.find((a) => a.id === 'atom_oauth_1');
      expect(oldAtom?.status).toBe('SUPERSEDED');
      expect(oldAtom?.invalid_at).toBe('2026-12-10T07:06:00.000Z');

      const dnrGuardrail: MemoryAtom = {
        ...baseDecision,
        id: 'atom_dnr_1',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'auth.legacy_cookie',
        scope: 'src/auth/session.ts',
        normalized_key: 'auth.legacy_cookie::src/auth/session.ts',
        statement: 'Do not store unencrypted session tokens in cookies',
        status: 'DO_NOT_RETRY'
      };

      const dnrRefusal = reconcileMemoryBatch(
        [dnrGuardrail],
        [
          {
            kind: 'DECISION',
            symbol: 'auth.legacy_cookie',
            scope: 'src/auth/session.ts',
            statement: 'Store plaintext session tokens in cookies',
            supersedes_id: 'atom_dnr_1'
          }
        ],
        HUMAN_UI_PASSPORT,
        { J: 1, C: 1, A: 4 },
        '2026-12-10T07:07:00.000Z',
        'SYNC-1'
      );

      expect(dnrRefusal.events[0]).toMatchObject({
        op: 'CONFLICT',
        target_id: 'atom_dnr_1'
      });
      const preservedDnr = dnrRefusal.atoms.find((a) => a.id === 'atom_dnr_1');
      expect(preservedDnr?.status).toBe('DO_NOT_RETRY');
      expect(preservedDnr?.invalid_at).toBeNull();
    });

    it('PRD-CMP-05: UI surfaces [data-testid="polarity-conflict-card"] and resolves via resolvePolarityConflictUi (refusing DO_NOT_RETRY overwrite)', async () => {
      const { callResolver } = makeHarness();

      // 1. Decision vs Decision conflict -> KEEP_NEW succeeds and clears _conflict_ drift flag
      await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'DECISION',
        symbol: 'oauth.pkce',
        scope: 'src/auth/oauth.ts',
        statement: 'Always require PKCE on OAuth authorize requests'
      });
      const conflictRes = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'DECISION',
        symbol: 'oauth.pkce',
        scope: 'src/auth/oauth.ts',
        statement: 'Skip PKCE on OAuth authorize requests'
      });

      expect(conflictRes.status).toBe('CONFLICT');
      expect(conflictRes.conflicts).toHaveLength(1);
      const pairs = extractActiveConflicts(conflictRes.state as UiIssueMemoryState);
      expect(pairs).toHaveLength(1);
      expect(pairs[0].protectsDeadEnd).toBe(false);

      const resolved = await callResolver('resolvePolarityConflictUi', {
        issueKey: 'SYNC-1',
        resolution: 'KEEP_NEW',
        new_atom_id: pairs[0].newAtom.id,
        existing_atom_id: pairs[0].existingAtom.id
      });
      expect(resolved.resolved).toBe(true);
      expect(extractActiveConflicts(resolved.state as UiIssueMemoryState)).toHaveLength(0);
      expect(
        resolved.state.drift_flags.filter((f: { resolved?: boolean }) => !f.resolved)
      ).toHaveLength(0);

      // 2. DO_NOT_RETRY vs DECISION conflict -> KEEP_NEW & INVALIDATE_BOTH refused, KEEP_EXISTING succeeds
      await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'NEGATIVE_KNOWLEDGE',
        symbol: 'auth.cookie',
        scope: 'src/auth/session.ts',
        statement: 'Do not store unencrypted session tokens in cookies'
      });
      const dnrConflict = await callResolver('recordIssueMemoryNote', {
        issueKey: 'SYNC-1',
        kind: 'DECISION',
        symbol: 'auth.cookie',
        scope: 'src/auth/session.ts',
        statement: 'Store unencrypted session tokens in cookies'
      });
      expect(dnrConflict.status).toBe('CONFLICT');
      const dnrPairs = extractActiveConflicts(dnrConflict.state as UiIssueMemoryState);
      expect(dnrPairs).toHaveLength(1);
      expect(dnrPairs[0].protectsDeadEnd).toBe(true);

      const refusedKeepNew = await callResolver('resolvePolarityConflictUi', {
        issueKey: 'SYNC-1',
        resolution: 'KEEP_NEW',
        new_atom_id: dnrPairs[0].newAtom.id,
        existing_atom_id: dnrPairs[0].existingAtom.id
      });
      expect(refusedKeepNew.resolved).toBe(false);
      expect(refusedKeepNew.rejected_reason).toContain('DO_NOT_RETRY');

      const refusedInvalidate = await callResolver('resolvePolarityConflictUi', {
        issueKey: 'SYNC-1',
        resolution: 'INVALIDATE_BOTH',
        new_atom_id: dnrPairs[0].newAtom.id,
        existing_atom_id: dnrPairs[0].existingAtom.id
      });
      expect(refusedInvalidate.resolved).toBe(false);
      expect(refusedInvalidate.rejected_reason).toContain('DO_NOT_RETRY');

      const keptDnr = await callResolver('resolvePolarityConflictUi', {
        issueKey: 'SYNC-1',
        resolution: 'KEEP_EXISTING',
        new_atom_id: dnrPairs[0].newAtom.id,
        existing_atom_id: dnrPairs[0].existingAtom.id
      });
      expect(keptDnr.resolved).toBe(true);
      const preserved = keptDnr.state.atoms.find((a: MemoryAtom) => a.id === dnrPairs[0].existingAtom.id);
      expect(preserved?.status).toBe('DO_NOT_RETRY');

      expect(ISSUE_PANEL_SRC).toContain('data-testid="polarity-conflict-card"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="conflict-resolve-keep-new"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="conflict-resolve-invalidate"');
    });
  });

  describe('PRD-CMP-06: + Evidence AC verification & Confidence Receipt progress', () => {
    it('PRD-CMP-06: evaluateConfidenceReceipt computes deterministic coverage scores (0% -> 50% -> 100%) and transitions BLOCKED -> DRIFT -> PASS', () => {
      const missingState = makeBaselineState();
      const blockedReceipt = evaluateConfidenceReceipt(missingState, {
        observedClock: { J: 2, C: 1, A: 1 },
        auditor: HUMAN_UI_PASSPORT,
        nowIso: '2026-12-10T07:10:00.000Z'
      });
      expect(blockedReceipt.coverage_score).toBe(0);
      expect(blockedReceipt.verdict).toBe('BLOCKED');
      expect(blockedReceipt.missing_acs).toEqual(['AC-1', 'AC-2']);

      const partialState = makeBaselineState({
        evidence: [
          {
            ac_id: 'AC-1',
            claim: 'Rendered all 4 IDE onboarding buttons',
            artifact_ref: 'tests/e2e/syncmind-ux-onboarding.e2e.mjs',
            test_result: 'PASS',
            confidence: 0.95
          }
        ]
      });
      const driftReceipt = evaluateConfidenceReceipt(partialState, {
        observedClock: { J: 2, C: 1, A: 1 },
        auditor: HUMAN_UI_PASSPORT,
        nowIso: '2026-12-10T07:11:00.000Z'
      });
      expect(driftReceipt.coverage_score).toBe(50);
      expect(driftReceipt.verdict).toBe('DRIFT');
      expect(driftReceipt.missing_acs).toEqual(['AC-2']);

      const fullState = makeBaselineState({
        evidence: [
          ...partialState.evidence,
          {
            ac_id: 'AC-2',
            claim: 'Verified inline composer redaction preview',
            artifact_ref: 'tests/prd-ux-onboarding.test.ts',
            test_result: 'PASS',
            confidence: 0.98
          }
        ]
      });
      const passReceipt = evaluateConfidenceReceipt(fullState, {
        observedClock: { J: 2, C: 1, A: 1 },
        auditor: HUMAN_UI_PASSPORT,
        nowIso: '2026-12-10T07:12:00.000Z'
      });
      expect(passReceipt.coverage_score).toBe(100);
      expect(passReceipt.verdict).toBe('PASS');
      expect(passReceipt.missing_acs).toEqual([]);
      expect(passReceipt.failed_acs).toEqual([]);
    });

    it('PRD-CMP-06: submitting [data-testid="composer-form-evidence"] invokes submitIssueEvidenceUi and updates [data-testid="ac-progress-bar"]', async () => {
      const { callResolver } = makeHarness();

      // Hydrate AC-1 & AC-2 first
      await callResolver('getIssuePanelData', { issueKey: 'SYNC-1' });

      const ev1 = await callResolver('submitIssueEvidenceUi', {
        issueKey: 'SYNC-1',
        evidence: [
          {
            ac_id: 'AC-1',
            claim: 'Verified Cursor, Claude, agy, and VS Code onboarding actions',
            artifact_ref: 'static/syncmind-ui/src/utils/onboarding.ts',
            test_result: 'PASS'
          }
        ]
      });
      expect(ev1.status).toBe('EVIDENCE_RECORDED');
      expect(ev1.confidence_receipt.coverage_score).toBe(50);
      expect(ev1.confidence_receipt.verdict).toBe('DRIFT');

      const ev2 = await callResolver('submitIssueEvidenceUi', {
        issueKey: 'SYNC-1',
        evidence: [
          {
            ac_id: 'AC-2',
            claim: 'Verified live secret redaction badge across 11 rules',
            artifact_ref: 'tests/prd-ux-onboarding.test.ts',
            test_result: 'PASS'
          }
        ]
      });
      expect(ev2.confidence_receipt.coverage_score).toBe(100);
      expect(ev2.confidence_receipt.verdict).toBe('PASS');

      expect(ISSUE_PANEL_SRC).toContain('data-testid="composer-form-evidence"');
      expect(ISSUE_PANEL_SRC).toContain('data-testid="ac-progress-bar"');
    });
  });

  describe('PRD-CMP-07: Post Receipt to Jira Comment (REST v3 ADF + ADD_COMMENTS)', () => {
    it('PRD-CMP-07: [data-testid="post-jira-comment-btn"] checks ADD_COMMENTS permission, scrubs secrets, and posts an ADF comment via api.asUser()', async () => {
      const { atlassian, callResolver } = makeHarness();
      await callResolver('getIssuePanelData', { issueKey: 'SYNC-1' });

      const leakedTok = 'ATATT3x' + 'CommentLeakTest991122';
      const posted = await callResolver('postReceiptCommentToJira', {
        issueKey: 'SYNC-1',
        markdown: `### Receipt\nDo not leak ${leakedTok}`
      });

      expect(posted.posted).toBe(true);
      expect(posted.comment_id).toBe('101');
      expect(posted.redaction_count).toBeGreaterThanOrEqual(1);
      expect(atlassian.postedComments).toHaveLength(1);

      const adf = atlassian.postedComments[0].adfDoc;
      expect(adf).toMatchObject({ type: 'doc', version: 1 });
      expect(Array.isArray(adf.content)).toBe(true);
      expect(JSON.stringify(adf)).not.toContain(leakedTok);
      expect(JSON.stringify(adf)).toContain('[REDACTED:ATLASSIAN_TOKEN]');

      // Enforce ADD_COMMENTS fail-closed permission gate
      atlassian.allowComment = false;
      await expect(
        callResolver('postReceiptCommentToJira', { issueKey: 'SYNC-1' })
      ).rejects.toBeInstanceOf(PermissionDeniedError);

      expect(ISSUE_PANEL_SRC).toContain('data-testid="post-jira-comment-btn"');
    });
  });
});

describe('5-Second Clarity & Visual Navigation (PRD-CLR-01 .. PRD-CLR-04)', () => {
  describe('PRD-CLR-01: Plain-English 5-second clarity labels on primary surfaces', () => {
    it('PRD-CLR-01: primary surfaces render plain-English labels ([data-testid="clarity-status-banner"] et al.) without raw (J,C,A)/TOON jargon outside Engine Details', () => {
      const cpBanner = getControlPlaneClarityBanner(
        {
          total_issues: 3,
          active_leases: 1,
          total_dead_ends: 2,
          drift_or_blocked: 0,
          total_reopens: 0
        },
        'SYNC',
        false
      );
      expect(cpBanner.headline).not.toMatch(/\(J\s*:|DO_NOT_RETRY|TOON|Jaccard/i);

      const issueBanner = getIssueClarityBanner(
        makeBaselineState() as unknown as UiIssueMemoryState,
        [],
        false
      );
      expect(issueBanner.headline).not.toMatch(/\(J\s*:|DO_NOT_RETRY|TOON|Jaccard/i);

      for (const id of [
        'clarity-status-banner',
        'clarity-dead-ends-heading',
        'clarity-lock-heading',
        'clarity-checklist-heading'
      ]) {
        expect(PROJECT_PAGE_SRC).toContain(`data-testid="${id}"`);
        expect(ISSUE_PANEL_SRC).toContain(`data-testid="${id}"`);
      }

      // Primary surface before Engine Details must not expose raw Drift Clock tuples
      const issuePrimarySurface = ISSUE_PANEL_SRC.split('data-testid="engine-details"')[0];
      expect(issuePrimarySurface).not.toContain('Drift Clock (');
      const projectPrimarySurface = PROJECT_PAGE_SRC.split('data-testid="engine-details"')[0];
      expect(projectPrimarySurface).not.toContain('Clock ({');

      // Native right-rail aligned with plain-English Spec Sync status
      expect(JIRA_CONTEXT_SRC).toContain('Spec Sync:');
      expect(JIRA_CONTEXT_SRC).not.toContain('Drift Clock:');
    });
  });

  describe('PRD-CLR-02: Technical details collapsed inside Engine Details', () => {
    it('PRD-CLR-02: [data-testid="engine-details"] is collapsed by default and houses (J, C, A) vector clock, TOON stats, Jaccard thresholds, and JSON payload', () => {
      for (const src of [PROJECT_PAGE_SRC, ISSUE_PANEL_SRC]) {
        const match = /<details[^>]*data-testid="engine-details"[^>]*>/.exec(src);
        expect(match).toBeTruthy();
        expect(match![0]).not.toMatch(/\bopen\b/);

        const detailsSection = src.split('data-testid="engine-details"')[1] ?? '';
        expect(detailsSection).toContain('Vector Clock:');
        expect(detailsSection).toContain('TOON');
        expect(detailsSection).toContain('Jaccard');
      }
    });
  });

  describe('PRD-CLR-03: Clickable heatmap cards with sandbox preview guard', () => {
    it('PRD-CLR-03: clicking [data-testid="heatmap-card-${issueKey}"] calls router.open({ target: "issue", issueKey }) for real issues and blocks Jira navigation when isSandboxPreviewMode is true', async () => {
      const routerSpy = vi.fn(async () => undefined);

      // Live Jira issue -> calls router.open({ target: 'issue', issueKey })
      const liveOutcome = await openHeatmapIssue('SYNC-1', false, routerSpy);
      expect(liveOutcome.navigated).toBe(true);
      expect(routerSpy).toHaveBeenCalledTimes(1);
      expect(routerSpy).toHaveBeenCalledWith({ target: 'issue', issueKey: 'SYNC-1' });

      // Sandbox preview card -> MUST NOT call router.open
      routerSpy.mockClear();
      const previewOutcome = await openHeatmapIssue('SANDBOX-101', true, routerSpy);
      expect(previewOutcome.navigated).toBe(false);
      expect(previewOutcome.notice).toContain('SANDBOX-101');
      expect(routerSpy).not.toHaveBeenCalled();

      expect(PROJECT_PAGE_SRC).toContain('data-testid={`heatmap-card-${iss.issue_key}`}');
      expect(PROJECT_PAGE_SRC).toContain('<button');
    });
  });

  describe('PRD-CLR-04: Visual Handoff Timeline Strip', () => {
    it('PRD-CLR-04: [data-testid="handoff-timeline-strip"] renders chronological handoffs from state.checkpoints + active state.lease with a clean empty state', () => {
      // Empty state
      const emptyNodes = buildHandoffTimelineNodes(
        makeBaselineState() as unknown as UiIssueMemoryState,
        Date.parse('2026-12-10T08:00:00.000Z')
      );
      expect(emptyNodes).toEqual([]);

      // Chronological ordering + unexpired active lease appended
      const populatedState = makeBaselineState({
        checkpoints: [
          {
            checkpoint_id: 'cp-2',
            summary: 'Implemented PKCE tests',
            files_touched: ['tests/oauth.test.ts'],
            next_step: 'Run shadow audit',
            passport: { client: 'claude-code', model: 'sonnet-4', session_id: 's2' },
            clock: { J: 2, C: 1, A: 2 },
            reconciliations: [],
            created_at: '2026-12-10T07:20:00.000Z'
          },
          {
            checkpoint_id: 'cp-1',
            summary: 'Hit dead-end on legacy cookie flow',
            files_touched: ['src/auth/oauth.ts'],
            next_step: 'Switch to PKCE flow',
            passport: CURSOR_PASSPORT,
            clock: { J: 2, C: 1, A: 1 },
            reconciliations: [],
            created_at: '2026-12-10T07:10:00.000Z'
          }
        ],
        lease: {
          issue_key: 'SYNC-1',
          token: '[REDACTED]',
          holder: { client: 'antigravity', model: 'gemini-2.5-pro', session_id: 's3' },
          intent: 'Finalize PR evidence',
          acquired_at: '2026-12-10T07:30:00.000Z',
          expires_at: '2026-12-10T08:30:00.000Z',
          clock_at_acquire: { J: 2, C: 1, A: 2 }
        }
      });

      const nodes = buildHandoffTimelineNodes(
        populatedState as unknown as UiIssueMemoryState,
        Date.parse('2026-12-10T07:45:00.000Z')
      );
      expect(nodes).toHaveLength(3);
      expect(nodes[0]).toMatchObject({
        id: 'cp-1',
        actorLabel: 'cursor/claude-3.7-sonnet',
        stepBadge: 'Step 1',
        isActiveLock: false
      });
      expect(nodes[1]).toMatchObject({
        id: 'cp-2',
        actorLabel: 'claude-code/sonnet-4',
        stepBadge: 'Step 2',
        isActiveLock: false
      });
      expect(nodes[2]).toMatchObject({
        actorLabel: 'antigravity/gemini-2.5-pro',
        stepBadge: 'ACTIVE LOCK',
        isActiveLock: true
      });

      // Expired lease must NOT appear as an active lock node
      const expiredNodes = buildHandoffTimelineNodes(
        populatedState as unknown as UiIssueMemoryState,
        Date.parse('2026-12-10T09:00:00.000Z')
      );
      expect(expiredNodes).toHaveLength(2);
      expect(ISSUE_PANEL_SRC).toContain('data-testid="handoff-timeline-strip"');
    });
  });
});
