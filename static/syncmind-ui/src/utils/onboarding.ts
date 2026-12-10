export const CANONICAL_MCP_ENDPOINT =
  'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
export const ADMIN_MCP_URL = 'https://admin.atlassian.com';

export type IdeTargetId = 'cursor' | 'claude' | 'agy' | 'vscode';

export interface IdeConnectSpec {
  id: IdeTargetId;
  label: string;
  shortDesc: string;
  actionType: 'deeplink' | 'copy';
  deepLinkUrl?: string;
  cliCommand?: string;
  configFileName: string;
  configJson: string;
}

function toBase64Utf8(input: string): string {
  if (typeof globalThis.btoa === 'function') {
    const bytes = new TextEncoder().encode(input);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return globalThis.btoa(binary);
  }
  return Buffer.from(input, 'utf8').toString('base64');
}

export function buildCursorDeepLink(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  const base64 = toBase64Utf8(JSON.stringify({ url: mcpEndpoint }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=${encodeURIComponent(base64)}`;
}

export function buildCursorFallbackJson(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return JSON.stringify(
    {
      mcpServers: {
        syncmind: {
          url: mcpEndpoint
        }
      }
    },
    null,
    2
  );
}

export function buildClaudeCliCommand(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return `claude mcp add --transport http syncmind ${mcpEndpoint}`;
}

export function buildClaudeFallbackJson(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return JSON.stringify(
    {
      mcpServers: {
        syncmind: {
          type: 'http',
          url: mcpEndpoint
        }
      }
    },
    null,
    2
  );
}

export function buildAgyCliCommand(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return `agy mcp add syncmind ${mcpEndpoint}`;
}

export function buildAgyFallbackJson(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return JSON.stringify(
    {
      mcpServers: {
        syncmind: {
          serverUrl: mcpEndpoint
        }
      }
    },
    null,
    2
  );
}

export function buildVscodeDeepLink(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  const payload = JSON.stringify({
    name: 'syncmind',
    type: 'http',
    url: mcpEndpoint
  });
  return `vscode:mcp/install?${encodeURIComponent(payload)}`;
}

export function buildVscodeFallbackJson(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return JSON.stringify(
    {
      servers: {
        syncmind: {
          type: 'http',
          url: mcpEndpoint
        }
      }
    },
    null,
    2
  );
}

export function buildIdeConnectSpecs(mcpEndpoint = CANONICAL_MCP_ENDPOINT): Record<IdeTargetId, IdeConnectSpec> {
  return {
    cursor: {
      id: 'cursor',
      label: 'Connect Cursor',
      shortDesc: '1-click deep-link + .cursor/mcp.json',
      actionType: 'deeplink',
      deepLinkUrl: buildCursorDeepLink(mcpEndpoint),
      configFileName: '.cursor/mcp.json',
      configJson: buildCursorFallbackJson(mcpEndpoint)
    },
    claude: {
      id: 'claude',
      label: 'Connect Claude Code',
      shortDesc: 'Copy CLI command + .mcp.json',
      actionType: 'copy',
      cliCommand: buildClaudeCliCommand(mcpEndpoint),
      configFileName: '.mcp.json',
      configJson: buildClaudeFallbackJson(mcpEndpoint)
    },
    agy: {
      id: 'agy',
      label: 'Connect Antigravity (agy)',
      shortDesc: 'Copy agy helper + mcp_config.json',
      actionType: 'copy',
      cliCommand: buildAgyCliCommand(mcpEndpoint),
      configFileName: 'mcp_config.json',
      configJson: buildAgyFallbackJson(mcpEndpoint)
    },
    vscode: {
      id: 'vscode',
      label: 'Connect VS Code',
      shortDesc: '1-click URI + .vscode/mcp.json',
      actionType: 'deeplink',
      deepLinkUrl: buildVscodeDeepLink(mcpEndpoint),
      configFileName: '.vscode/mcp.json',
      configJson: buildVscodeFallbackJson(mcpEndpoint)
    }
  };
}

export function buildCursorRulesTemplate(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return [
    '# SyncMind Cross-Agent Working Memory Rules (.cursorrules)',
    `MCP Server: ${mcpEndpoint}`,
    '',
    'Before editing any file tied to a Jira issue (e.g., SYNC-1), follow the mandatory 5-step loop:',
    '1. syncmind-preflight(issueKey, role="implementer", format="toon", client="cursor", model, sessionId)',
    '   - Always inspect do_not_retry_guardrails, sibling_collisions, and vector clock (J, C, A) first.',
    '   - Never repeat a path marked DO_NOT_RETRY or violate a sibling-ticket contract.',
    '2. syncmind-acquire-lease(issueKey, intent, ttlSeconds=900, client="cursor", model, sessionId)',
    '   - If status === "CONFLICT", stop and coordinate rather than overwriting active work.',
    '3. syncmind-checkpoint(issueKey, leaseToken, summary, nextStep, filesTouchedJson, atomsJson, observedClockJson, ...)',
    '   - Record NEGATIVE_KNOWLEDGE for dead-ends and DECISION/CONTRACT for architectural choices.',
    '   - If drift_warning reports stale J (Jira AC) or C (Confluence ADR), re-run syncmind-preflight immediately.',
    '4. syncmind-submit-evidence(issueKey, leaseToken, evidenceJson, observedClockJson, ...)',
    '   - Map deterministic test/artifact proof to each ac_id before completion.',
    '5. syncmind-resolve-loop(issueKey, resolutionSummary, outcome="COMPLETED"|"HANDOFF"|"BLOCKED", releaseLease=true, leaseToken, ...)'
  ].join('\n');
}

export function buildClaudeMdTemplate(mcpEndpoint = CANONICAL_MCP_ENDPOINT): string {
  return [
    '# SyncMind Cross-Agent Working Memory Protocol (CLAUDE.md)',
    '',
    `Connect to SyncMind Forge MCP (\`${mcpEndpoint}\`) and execute the mandatory 5-step working-memory loop for every Jira issue:`,
    '',
    '1. **Preflight (`syncmind-preflight`):** Pass `issueKey`, `role="implementer"` (or `"model_handoff"`), `format="toon"`, `client="claude-code"`, `model`, and `sessionId`. Read `do_not_retry_guardrails`, `sibling_collisions`, and `(J, C, A)` drift status before touching code.',
    '2. **Acquire Lease (`syncmind-acquire-lease`):** Claim a cooperative lock (`ttlSeconds` 30-7200). Halt if `status === "CONFLICT"`.',
    '3. **Checkpoint (`syncmind-checkpoint`):** Persist `NEGATIVE_KNOWLEDGE` dead-ends (`DO_NOT_RETRY`), `DECISION`/`CONTRACT` atoms, `filesTouchedJson`, and `observedClockJson`. Re-run `syncmind-preflight` if `drift_warning` flags stale `J` or `C`.',
    '4. **Submit Evidence (`syncmind-submit-evidence`):** Attach AC-mapped `evidenceJson` (`ac_id`, `claim`, `artifact_ref`, `test_command`, `test_result`, `confidence`) to compute the Confidence Receipt.',
    '5. **Resolve Loop (`syncmind-resolve-loop`):** Finalize with `outcome` (`COMPLETED` | `HANDOFF` | `BLOCKED`) and `releaseLease`.'
  ].join('\n');
}

export function buildStarterPrompt(
  projectKey: string,
  mcpEndpoint = CANONICAL_MCP_ENDPOINT
): string {
  const key = projectKey || 'SANDBOX';
  return [
    `Before editing any file for ${key} tickets, connect to SyncMind MCP (${mcpEndpoint}) and call:`,
    `1. syncmind-preflight(issueKey="${key}-101", role="implementer", format="toon", client="cursor", model="claude-3.7", sessionId="sess-1")`,
    `2. syncmind-acquire-lease(issueKey="${key}-101", intent="Implement AC", ttlSeconds=900, client="cursor", model="claude-3.7", sessionId="sess-1")`,
    '3. syncmind-checkpoint(...) after dead-ends/decisions',
    '4. syncmind-submit-evidence(...) + syncmind-resolve-loop(...)'
  ].join('\n');
}

export async function openAdminMcpSettings(
  openUrl: (location: string) => Promise<void>
): Promise<void> {
  await openUrl(ADMIN_MCP_URL);
}
