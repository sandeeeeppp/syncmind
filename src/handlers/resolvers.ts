import Resolver from '@forge/resolver';
import { ForgeAtlassianClient, type AtlassianClient } from '../integrations/atlassian';
import {
  buildReopenAutopsy,
  evaluateConfidenceReceipt,
  formatClock,
  isLeaseExpired,
  maskLeaseToken,
  reconcileMemoryBatch
} from '../kernel';
import { runFourEpochSandbox } from '../service/sandbox';
import { SyncMindService } from '../service/syncmind-service';
import { assertValidIssueKey, assertValidPageId, assertValidProjectKey } from '../storage/keys';
import { createBlankIssueState, SyncMindRepository } from '../storage/kvs-store';

export function createUiResolver(
  service: SyncMindService = new SyncMindService(),
  repo: SyncMindRepository = new SyncMindRepository(),
  atlassian: AtlassianClient = new ForgeAtlassianClient()
) {
  const resolver = new Resolver();

  resolver.define('getIssueContextSummary', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    await atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS']);
    const canEdit = await atlassian.hasUserPermission({ issueKey }, ['EDIT_ISSUES']);

    const pre = await service.preflight(
      { issueKey, role: 'human_reviewer', format: 'json', hydrateRemote: true },
      { requireUserAuth: true, readOnly: !canEdit }
    );
    const state = pre.state;
    const activeLease = state.lease && !isLeaseExpired(state.lease) ? state.lease : null;

    return {
      issue_key: issueKey,
      clock: state.clock,
      clock_label: formatClock(state.clock),
      lease_holder: activeLease ? `${activeLease.holder.client}/${activeLease.holder.model}` : 'Unlocked',
      dead_end_count: state.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length,
      collision_count: pre.collisions.length,
      verdict: state.last_receipt?.verdict ?? 'UNAUDITED',
      coverage_score: state.last_receipt?.coverage_score ?? 0,
      reopen_count: state.reopen_autopsies.length,
      estimated_tokens: pre.compiled_lens.estimated_tokens,
      raw_estimated_tokens: pre.compiled_lens.raw_estimated_tokens,
      savings_pct: pre.compiled_lens.savings_pct,
      token_budget: pre.compiled_lens.token_budget,
      can_edit: canEdit,
      handoff_prompt: `Use syncmind-preflight(issueKey="${issueKey}", role="model_handoff", format="toon") first. Clock=${formatClock(state.clock)} | DeadEnds=${state.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length} | Verdict=${state.last_receipt?.verdict ?? 'UNAUDITED'}.`
    };
  });

  resolver.define('getConfluenceBylineSummary', async (req) => {
    const rawPageId = req.payload?.pageId ?? req.context?.extension?.content?.id ?? '';
    const pageId = assertValidPageId(String(rawPageId));
    return service.getConfluenceBylineSummary(pageId);
  });

  resolver.define('syncConfluenceBylineSpec', async (req) => {
    const rawPageId = req.payload?.pageId ?? req.context?.extension?.content?.id ?? '';
    const pageId = assertValidPageId(String(rawPageId));
    const linkedIssueKey =
      typeof req.payload?.linkedIssueKey === 'string' && req.payload.linkedIssueKey.trim()
        ? req.payload.linkedIssueKey.trim()
        : undefined;
    return service.syncConfluenceBylineSpec(pageId, linkedIssueKey);
  });

  resolver.define('getIssuePanelData', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    const role = (req.payload?.role ?? 'human_reviewer') as
      | 'implementer'
      | 'model_handoff'
      | 'human_reviewer'
      | 'pm_drift';
    const format = req.payload?.format === 'toon' ? 'toon' : 'json';

    await atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS']);
    const canEdit = await atlassian.hasUserPermission({ issueKey }, ['EDIT_ISSUES']);
    const canComment = await atlassian.hasUserPermission({ issueKey }, ['ADD_COMMENTS']);
    const pre = await service.preflight(
      { issueKey, role, format, hydrateRemote: true },
      { requireUserAuth: true, readOnly: !canEdit }
    );
    return {
      issue_key: issueKey,
      state: pre.state,
      lens: pre.compiled_lens,
      collisions: pre.collisions,
      twg_status: pre.twg_status,
      confluence_status: pre.confluence_status ?? null,
      can_edit: canEdit,
      can_comment: canComment
    };
  });

  resolver.define('recordIssueMemoryNote', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    const kind =
      req.payload?.kind === 'NEGATIVE_KNOWLEDGE' || req.payload?.kind === 'CONTRACT'
        ? req.payload.kind
        : 'DECISION';
    return service.recordHumanMemoryNote(
      {
        issueKey,
        kind,
        symbol: String(req.payload?.symbol ?? ''),
        scope: String(req.payload?.scope ?? issueKey),
        statement: String(req.payload?.statement ?? ''),
        failure_reason:
          typeof req.payload?.failure_reason === 'string' ? req.payload.failure_reason : undefined,
        supersedes_id:
          typeof req.payload?.supersedes_id === 'string' ? req.payload.supersedes_id : undefined,
        explicit_invalidate: req.payload?.explicit_invalidate === true,
        passport: {
          client: 'jira-ui',
          model: 'human-composer',
          session_id: String(req.context?.accountId ?? 'ui-user')
        }
      },
      { requireUserAuth: true }
    );
  });

  resolver.define('submitIssueEvidenceUi', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    const evidence = Array.isArray(req.payload?.evidence) ? req.payload.evidence : [];
    return service.submitHumanEvidence(
      {
        issueKey,
        evidence: evidence as Array<{
          ac_id: string;
          claim: string;
          artifact_ref: string;
          test_command?: string;
          test_result: 'PASS' | 'FAIL' | 'SKIPPED';
          confidence?: number;
        }>,
        passport: {
          client: 'jira-ui',
          model: 'human-composer',
          session_id: String(req.context?.accountId ?? 'ui-user')
        }
      },
      { requireUserAuth: true }
    );
  });

  resolver.define('resolvePolarityConflictUi', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    const resolutionRaw = String(req.payload?.resolution ?? '');
    const resolution =
      resolutionRaw === 'KEEP_NEW' ||
      resolutionRaw === 'KEEP_EXISTING' ||
      resolutionRaw === 'INVALIDATE_BOTH'
        ? resolutionRaw
        : 'KEEP_EXISTING';
    return service.resolvePolarityConflict(
      {
        issueKey,
        resolution,
        new_atom_id: String(req.payload?.new_atom_id ?? ''),
        existing_atom_id: String(req.payload?.existing_atom_id ?? ''),
        passport: {
          client: 'jira-ui',
          model: 'human-composer',
          session_id: String(req.context?.accountId ?? 'ui-user')
        }
      },
      { requireUserAuth: true }
    );
  });

  resolver.define('postReceiptCommentToJira', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    return service.postReceiptComment(
      {
        issueKey,
        markdown: typeof req.payload?.markdown === 'string' ? req.payload.markdown : undefined
      },
      { requireUserAuth: true }
    );
  });

  resolver.define('runShadowAuditLocal', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    await atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    const state = await repo.getOrCreateIssueState(issueKey);
    const auditor = {
      client: 'rovo-shadow-reviewer',
      model: 'deterministic-contract-kernel',
      session_id: String(req.context?.accountId ?? 'ui-reviewer')
    };
    const auditedClock =
      state.lease?.clock_at_acquire ??
      state.checkpoints[state.checkpoints.length - 1]?.clock ??
      state.clock;

    const preview = evaluateConfidenceReceipt(state, {
      observedClock: auditedClock,
      auditor
    });
    const res = await service.writeShadowVerdict(
      {
        issueKey,
        verdict: preview.verdict,
        rationale: `UI-triggered deterministic contract audit (${preview.coverage_score}% AC coverage${preview.stale_dimensions.length ? `, stale=${preview.stale_dimensions.join(',')}` : ''})`,
        observedClock: auditedClock,
        passport: auditor
      },
      { requireUserAuth: true }
    );
    return res;
  });

  resolver.define('releaseIssueLease', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    await atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    const { state: saved, result: released } = await repo.updateIssueState<boolean>(
      issueKey,
      (state) => {
        if (!state.lease) {
          return { commit: false, result: false };
        }
        return {
          commit: true,
          nextState: {
            ...state,
            lease: null,
            updated_at: new Date().toISOString()
          },
          result: true
        };
      }
    );
    if (!released) {
      return { issue_key: issueKey, released: false, message: 'No active lease.' };
    }
    return { issue_key: issueKey, released: true, state: saved };
  });

  resolver.define('triggerReopenAutopsy', async (req) => {
    const issueKey = assertValidIssueKey(
      String(req.payload?.issueKey ?? req.context?.extension?.issue?.key ?? '')
    );
    const previewOnly = req.payload?.preview === true;
    await atlassian.assertUserPermission(
      { issueKey },
      previewOnly ? ['BROWSE_PROJECTS'] : ['BROWSE_PROJECTS', 'EDIT_ISSUES']
    );
    if (previewOnly) {
      const state = await repo.getOrCreateIssueState(issueKey);
      const autopsy = buildReopenAutopsy(
        state,
        String(req.payload?.fromStatus ?? 'Done'),
        String(req.payload?.toStatus ?? state.issue_status ?? 'Reopened')
      );
      return {
        issue_key: issueKey,
        autopsy,
        state: { ...state, lease: maskLeaseToken(state.lease) },
        preview: true
      };
    }
    const { state: saved, result: autopsy } = await repo.updateIssueState(issueKey, (state) => {
      const nextAutopsy = buildReopenAutopsy(
        state,
        String(req.payload?.fromStatus ?? 'Done'),
        String(req.payload?.toStatus ?? state.issue_status ?? 'Reopened')
      );
      return {
        commit: true,
        nextState: {
          ...state,
          reopen_autopsies: [...state.reopen_autopsies, nextAutopsy],
          updated_at: new Date().toISOString()
        },
        result: nextAutopsy
      };
    });
    return {
      issue_key: issueKey,
      autopsy,
      state: { ...saved, lease: maskLeaseToken(saved.lease) },
      preview: false
    };
  });

  resolver.define('getAccessibleProjects', async () => {
    if (atlassian.listAccessibleProjects) {
      const projects = await atlassian.listAccessibleProjects(25);
      return { projects };
    }
    await atlassian.assertUserPermission({}, ['BROWSE_PROJECTS']);
    return { projects: [] };
  });

  resolver.define('getProjectDashboardData', async (req) => {
    const projectKey = assertValidProjectKey(
      String(req.payload?.projectKey ?? req.context?.extension?.project?.key ?? '')
    );
    await atlassian.assertUserPermission({ projectKey }, ['BROWSE_PROJECTS']);
    return service.getProjectDashboard(projectKey);
  });

  resolver.define('runSandboxSimulation', async (req) => {
    const rawProjectKey =
      String(
        req.payload?.projectKey ?? req.context?.extension?.project?.key ?? 'SANDBOX'
      ).trim() || 'SANDBOX';
    const projectKey = assertValidProjectKey(rawProjectKey);
    const hasBrowse = await atlassian.hasUserPermission({}, ['BROWSE_PROJECTS']);
    if (!hasBrowse) {
      // Allow authenticated Jira user on a brand-new 0-project site (where BROWSE_PROJECTS has no project yet)
      const projects = atlassian.listAccessibleProjects ? await atlassian.listAccessibleProjects(1) : null;
      if (!projects || projects.length > 0) {
        await atlassian.assertUserPermission({}, ['BROWSE_PROJECTS']);
      }
    }
    return runFourEpochSandbox(projectKey);
  });

  resolver.define('seedDemoProject', async (req) => {
    const projectKey = assertValidProjectKey(
      String(req.payload?.projectKey ?? req.context?.extension?.project?.key ?? 'SYNC')
    );
    await atlassian.assertUserPermission({ projectKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    const sim = await runFourEpochSandbox(projectKey);
    const epoch4 = sim.epochs[3];
    const demoA = `${projectKey}-100`;
    const demoB = `${projectKey}-101`;
    const nowIso = new Date().toISOString();
    const demoAPassport = { client: 'cursor', model: 'claude-3.7-sonnet', session_id: 'demo-seed-100' };
    const demoAClock = { J: 1, C: 0, A: 1 };
    const demoAReconciled = reconcileMemoryBatch(
      [],
      [
        {
          kind: 'CONTRACT',
          symbol: 'redis.hashTag',
          scope: 'src/store/redis.ts',
          statement: 'Always wrap Redis multi-key operations in {auth:tok} hash tags on cluster mode',
          tier: 'CORE'
        }
      ],
      demoAPassport,
      demoAClock,
      nowIso,
      demoA
    );
    const blankA = createBlankIssueState(
      demoA,
      '[DEMO] Redis token family store & cluster hash-tag contract',
      'In Progress',
      nowIso
    );
    blankA.clock = demoAClock;
    blankA.acceptance_criteria = [
      { id: 'AC-1', text: 'Use {auth:tok} hash tags for all Redis cluster multi-key ops', required: true }
    ];
    blankA.atoms = demoAReconciled.atoms;
    blankA.evidence = [
      {
        ac_id: 'AC-1',
        claim: 'Hash-tagged pipeline verified on Redis cluster',
        artifact_ref: 'tests/redis.test.ts#L18',
        test_result: 'PASS',
        confidence: 0.96,
        submitted_at: nowIso,
        passport: demoAPassport
      }
    ];
    blankA.neighbors = [
      {
        key: demoB,
        type: 'jira_issue',
        relation: 'blocks',
        hop: 1,
        title: 'Harden OAuth2 refresh token rotation',
        source: 'sandbox'
      }
    ];
    blankA.last_receipt = evaluateConfidenceReceipt(blankA, {
      observedClock: demoAClock,
      auditor: demoAPassport,
      nowIso
    });

    await repo.saveIssueState(blankA);
    await repo.saveIssueState({
      ...epoch4.state,
      project_key: projectKey,
      issue_key: demoB,
      issue_summary: `[DEMO] ${epoch4.state.issue_summary}`,
      updated_at: nowIso
    });

    return service.getProjectDashboard(projectKey);
  });

  resolver.define('resetDemoProject', async (req) => {
    const projectKey = assertValidProjectKey(
      String(req.payload?.projectKey ?? req.context?.extension?.project?.key ?? 'SYNC')
    );
    await atlassian.assertUserPermission({ projectKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    await repo.deleteIssueState(`${projectKey}-100`);
    await repo.deleteIssueState(`${projectKey}-101`);
    return service.getProjectDashboard(projectKey);
  });

  return resolver.getDefinitions();
}

export async function confluenceBylineDynamicProps(
  event: Record<string, unknown>,
  _context?: Record<string, unknown>,
  service: SyncMindService = new SyncMindService()
) {
  try {
    const ext = (event?.extension ?? {}) as { content?: { id?: string | number } };
    const rawId = ext?.content?.id ?? (event?.content as { id?: string | number } | undefined)?.id ?? '';
    if (!rawId) {
      return {
        title: 'SyncMind ADR',
        tooltip: 'Open SyncMind Spec Anchor'
      };
    }
    const summary = await service.getConfluenceBylineSummary(String(rawId));
    return {
      title:
        summary.linked_issues.length > 0
          ? `SyncMind · v${summary.version} (${summary.linked_issues.length} linked)`
          : `SyncMind · ${summary.status_label}`,
      tooltip: `Confluence Clock C=v${summary.version} · Hash: ${summary.content_hash}`
    };
  } catch {
    return {
      title: 'SyncMind ADR',
      tooltip: 'Open SyncMind Spec Anchor'
    };
  }
}

export const handler = createUiResolver();
