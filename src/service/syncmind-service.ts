import crypto from 'node:crypto';
import {
  buildReopenAutopsy,
  bumpClock,
  compareClocks,
  compileRoleLens,
  detectNeighborCollisions,
  evaluateConfidenceReceipt,
  extractAcceptanceCriteria,
  isReopenTransition,
  mergeClocks,
  reconcileMemoryBatch,
  redactDeep,
  sanitizePassport,
  validateCooperativeLease,
  type AgentPassport,
  type AuditVerdict,
  type CompiledLens,
  type ConfidenceReceipt,
  type ConfluenceAdrLinkState,
  type ConfluenceSpecMeta,
  type EvidenceItem,
  type IncomingAtomInput,
  type IssueIndexSummary,
  type IssueMemoryState,
  type LensFormat,
  type MemoryAtom,
  type NeighborCollision,
  type ReopenAutopsy,
  type RoleLens,
  type VectorClock
} from '../kernel';
import {
  ForgeAtlassianClient,
  type AtlassianClient,
  type AuthMode,
  type ConfluenceSyncResult
} from '../integrations/atlassian';
import { assertValidIssueKey, assertValidPageId, assertValidProjectKey } from '../storage/keys';
import { SyncMindRepository } from '../storage/kvs-store';

export interface PreflightInput {
  issueKey: string;
  role?: RoleLens;
  format?: LensFormat;
  query?: string;
  tokenBudget?: number;
  page?: number;
  pageSize?: number;
  passport?: Partial<AgentPassport>;
  hydrateRemote?: boolean;
}

export interface AcquireLeaseInput {
  issueKey: string;
  intent: string;
  ttlSeconds?: number;
  passport?: Partial<AgentPassport>;
}

export interface CheckpointInput {
  issueKey: string;
  summary: string;
  filesTouched?: string[];
  nextStep: string;
  atoms?: IncomingAtomInput[];
  observedClock?: Partial<VectorClock>;
  leaseToken?: string;
  passport?: Partial<AgentPassport>;
}

export interface SubmitEvidenceInput {
  issueKey: string;
  evidence: EvidenceItem[];
  observedClock?: Partial<VectorClock>;
  leaseToken?: string;
  passport?: Partial<AgentPassport>;
}

export interface ResolveLoopInput {
  issueKey: string;
  resolutionSummary: string;
  outcome?: 'COMPLETED' | 'HANDOFF' | 'BLOCKED';
  releaseLease?: boolean;
  leaseToken?: string;
  passport?: Partial<AgentPassport>;
}

export interface WriteVerdictInput {
  issueKey: string;
  verdict: AuditVerdict;
  rationale: string;
  observedClock?: Partial<VectorClock>;
  passport?: Partial<AgentPassport>;
}

export interface FlagDriftInput {
  issueKey: string;
  reason: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH';
  passport?: Partial<AgentPassport>;
}

export class SyncMindService {
  constructor(
    private readonly repo: SyncMindRepository = new SyncMindRepository(),
    private readonly atlassian: AtlassianClient = new ForgeAtlassianClient()
  ) {}

  async preflight(
    input: PreflightInput,
    options: { requireUserAuth?: boolean; readOnly?: boolean } = {}
  ): Promise<{
    issue_key: string;
    clock: VectorClock;
    state: IssueMemoryState;
    compiled_lens: CompiledLens;
    confidence_receipt: ConfidenceReceipt | null;
    collisions: NeighborCollision[];
    twg_status: { used: boolean; fallback_reason?: string };
    confluence_status?: ConfluenceSyncResult;
  }> {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS']);
    }

    const persistedExisting = await this.repo.getIssueState(issueKey);
    let state = persistedExisting ?? await this.repo.getOrCreateIssueState(issueKey);
    let twgStatus: { used: boolean; fallback_reason?: string } = { used: false };
    let confluenceStatus: ConfluenceSyncResult | undefined;

    if (input.hydrateRemote !== false) {
      const remote = await this.atlassian.hydrateIssueGraph(issueKey);
      twgStatus = { used: remote.twg_used, fallback_reason: remote.twg_fallback_reason };
      const nowIso = new Date().toISOString();
      let changed = false;

      if (remote.summary && remote.summary !== state.issue_summary) {
        state.issue_summary = remote.summary;
        changed = true;
      }
      if (remote.status && remote.status !== state.issue_status) {
        state.issue_status = remote.status;
        changed = true;
      }
      if (remote.acceptance_criteria.length > 0) {
        const acChanged =
          JSON.stringify(remote.acceptance_criteria) !== JSON.stringify(state.acceptance_criteria);
        if (acChanged) {
          state.acceptance_criteria = remote.acceptance_criteria;
          changed = true;
        }
      }
      if (remote.neighbors.length > 0) {
        state.neighbors = remote.neighbors;
        changed = true;
      }

      // Cross-product Confluence ADR sync via live Confluence Content Properties (fallback to local KVS in tests)
      for (const pageId of remote.confluence_page_ids.slice(0, 4)) {
        const propRead = await this.atlassian.readConfluencePageProperty<ConfluenceSpecMeta>(
          pageId,
          'syncmind-spec-meta',
          { authMode: 'user' }
        );
        if (!confluenceStatus) {
          confluenceStatus = {
            installed: propRead.installed,
            degraded: propRead.degraded,
            page_id: pageId,
            version: propRead.page_version ?? propRead.value?.version,
            title: propRead.page_title ?? propRead.value?.title,
            reason: propRead.reason
          };
        }

        const localMeta = await this.repo.getConfluenceSpecMeta(pageId);
        let confMeta: ConfluenceSpecMeta | undefined = propRead.value ?? localMeta;

        if (propRead.installed && !propRead.degraded && propRead.page_version) {
          const liveVersion = Math.max(propRead.page_version, propRead.value?.version ?? 1);
          const liveTitle = propRead.page_title ?? propRead.value?.title ?? `Confluence #${pageId}`;
          const linkedIssues = Array.from(
            new Set([...(propRead.value?.linked_issues ?? []), ...(localMeta?.linked_issues ?? []), issueKey])
          );
          confMeta = {
            page_id: pageId,
            title: liveTitle,
            space_key: propRead.value?.space_key ?? localMeta?.space_key,
            version: liveVersion,
            updated_at: propRead.value?.updated_at ?? nowIso,
            content_hash:
              propRead.value?.content_hash ??
              crypto.createHash('sha256').update(`${pageId}:${liveVersion}:${liveTitle}`).digest('hex').slice(0, 20),
            linked_issues: linkedIssues
          };
          if (confluenceStatus.page_id === pageId) {
            confluenceStatus.version = liveVersion;
            confluenceStatus.title = liveTitle;
          }
        }

        if (confMeta) {
          const existingRefIdx = state.confluence_adr_refs.findIndex((r) => r.page_id === pageId);
          if (existingRefIdx === -1) {
            state.confluence_adr_refs.push(confMeta);
            state.clock = bumpClock(state.clock, 'C', confMeta.version);
            changed = true;
          } else if (confMeta.version > state.confluence_adr_refs[existingRefIdx].version) {
            state.confluence_adr_refs[existingRefIdx] = confMeta;
            state.clock = bumpClock(state.clock, 'C', confMeta.version);
            state.drift_flags.push({
              id: `drift_${issueKey}_c${confMeta.version}`,
              reason: `Linked Confluence spec "${confMeta.title ?? pageId}" updated to v${confMeta.version}.`,
              severity: 'HIGH',
              flagged_by: { client: 'confluence-sync', model: 'content-property', session_id: confMeta.content_hash },
              clock: { ...state.clock },
              created_at: nowIso
            });
            changed = true;
          }
        }
      }

      if (!options.readOnly && (changed || !persistedExisting)) {
        state.updated_at = nowIso;
        state = await this.repo.saveIssueState(state);
      }
    }

    // Load 1-2 hop neighbor atoms & states (from KVS sharded neighbor keys) for cross-issue BM25+RRF & collision detection
    const neighborAtoms: MemoryAtom[] = [];
    const neighborStates: Array<{ state: IssueMemoryState; hop: 1 | 2 }> = [];
    for (const n of state.neighbors.filter((nb) => nb.type === 'jira_issue').slice(0, 6)) {
      try {
        const nState = await this.repo.getIssueState(n.key);
        if (!nState) continue;
        neighborStates.push({ state: nState, hop: n.hop });
        n.verdict = nState.last_receipt?.verdict ?? 'UNAUDITED';
        for (const atom of nState.atoms) {
          if (atom.status === 'ACTIVE' || atom.status === 'DO_NOT_RETRY') {
            neighborAtoms.push({
              ...atom,
              source_issue: n.key,
              hop_distance: n.hop
            });
          }
        }
      } catch {
        // Ignore invalid/untracked neighbor issue keys
      }
    }

    const collisions = detectNeighborCollisions(state, neighborStates);
    for (const n of state.neighbors) {
      if (n.type === 'jira_issue') {
        n.has_collision = collisions.some((c) => c.neighbor_key === n.key);
      }
    }

    const compiledLens = compileRoleLens(state, {
      role: input.role ?? 'implementer',
      format: input.format ?? 'json',
      query: input.query,
      tokenBudget: input.tokenBudget,
      page: input.page,
      pageSize: input.pageSize,
      neighborAtoms,
      collisions
    });

    console.info(
      '[SyncMind][Preflight]',
      JSON.stringify({
        issueKey,
        clock: state.clock,
        role: input.role ?? 'implementer',
        twgUsed: twgStatus.used,
        twgFallbackReason: twgStatus.fallback_reason ?? null,
        neighbors: state.neighbors.length,
        collisions: collisions.length,
        verdict: state.last_receipt?.verdict ?? 'UNAUDITED'
      })
    );

    return {
      issue_key: issueKey,
      clock: state.clock,
      state,
      compiled_lens: compiledLens,
      confidence_receipt: state.last_receipt,
      collisions,
      twg_status: twgStatus,
      ...(confluenceStatus ? { confluence_status: confluenceStatus } : {})
    };
  }

  async acquireLease(
    input: AcquireLeaseInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(input.passport);
    const { attempt, state } = await this.repo.acquireCooperativeLease(
      issueKey,
      passport,
      input.intent,
      input.ttlSeconds
    );

    console.info(
      '[SyncMind][AcquireLease]',
      JSON.stringify({
        issueKey,
        status: attempt.status,
        client: passport.client,
        preempted: Boolean(attempt.preempted_expired),
        clock: state.clock
      })
    );

    return {
      issue_key: issueKey,
      status: attempt.status,
      lease: attempt.lease,
      conflict_holder: attempt.conflict_holder ?? null,
      remaining_seconds: attempt.remaining_seconds,
      preempted_expired: Boolean(attempt.preempted_expired),
      clock: state.clock
    };
  }

  async checkpoint(
    input: CheckpointInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(input.passport);
    const nowIso = new Date().toISOString();
    const state = await this.repo.getOrCreateIssueState(issueKey);

    const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
    if (!leaseCheck.valid) {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: leaseCheck.reason,
        clock: state.clock,
        active_lease: state.lease
      };
    }

    let driftWarning: {
      stale_dimensions: Array<'J' | 'C' | 'A'>;
      relation: string;
      message: string;
    } | null = null;

    if (input.observedClock) {
      const cmp = compareClocks(
        { J: input.observedClock.J ?? 0, C: input.observedClock.C ?? 0, A: input.observedClock.A ?? 0 },
        state.clock
      );
      if (cmp.is_stale_on_truth) {
        driftWarning = {
          stale_dimensions: cmp.stale_dimensions,
          relation: cmp.relation,
          message: `Observed clock is stale on [${cmp.stale_dimensions.join(', ')}]. Run syncmind-preflight to refresh Jira AC / Confluence ADR.`
        };
      }
    }

    const nextClock = bumpClock(state.clock, 'A');
    const reconciled = reconcileMemoryBatch(
      state.atoms,
      input.atoms ?? [],
      passport,
      nextClock,
      nowIso,
      issueKey
    );

    const sanitizedMeta = redactDeep({
      summary: input.summary.trim(),
      files_touched: (input.filesTouched ?? []).slice(0, 40),
      next_step: input.nextStep.trim()
    });

    const checkpointId = `cp_${issueKey}_a${nextClock.A}`;
    const nextState: IssueMemoryState = {
      ...state,
      clock: nextClock,
      atoms: reconciled.atoms,
      checkpoints: [
        ...state.checkpoints,
        {
          checkpoint_id: checkpointId,
          summary: sanitizedMeta.value.summary,
          files_touched: sanitizedMeta.value.files_touched,
          next_step: sanitizedMeta.value.next_step,
          passport,
          clock: nextClock,
          reconciliations: reconciled.events,
          created_at: nowIso
        }
      ],
      redaction_stats: {
        total_redactions:
          state.redaction_stats.total_redactions +
          reconciled.redactionCount +
          sanitizedMeta.redactionCount,
        last_redacted_types: Array.from(
          new Set([...reconciled.redactedTypes, ...sanitizedMeta.redactedTypes])
        )
      },
      updated_at: nowIso
    };

    const saved = await this.repo.saveIssueState(nextState);

    console.info(
      '[SyncMind][Checkpoint]',
      JSON.stringify({
        issueKey,
        checkpointId,
        clock: saved.clock,
        redactionCount: reconciled.redactionCount + sanitizedMeta.redactionCount,
        staleDims: driftWarning?.stale_dimensions ?? []
      })
    );

    return {
      issue_key: issueKey,
      status: 'CHECKPOINT_RECORDED' as const,
      checkpoint_id: checkpointId,
      clock: saved.clock,
      reconciliations: reconciled.events,
      redaction_count: reconciled.redactionCount + sanitizedMeta.redactionCount,
      drift_warning: driftWarning
    };
  }

  async submitEvidence(
    input: SubmitEvidenceInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(input.passport);
    const nowIso = new Date().toISOString();
    const state = await this.repo.getOrCreateIssueState(issueKey);

    const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
    if (!leaseCheck.valid) {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: leaseCheck.reason,
        clock: state.clock
      };
    }

    const cleanedEvidence = redactDeep(
      input.evidence.map((ev) => ({
        ...ev,
        ac_id: ev.ac_id.trim().toUpperCase(),
        submitted_at: ev.submitted_at ?? nowIso,
        passport
      }))
    );

    // Replace/append evidence by (ac_id, artifact_ref)
    const mergedMap = new Map<string, EvidenceItem>();
    for (const oldEv of state.evidence) {
      mergedMap.set(`${oldEv.ac_id.toUpperCase()}::${oldEv.artifact_ref}`, oldEv);
    }
    for (const newEv of cleanedEvidence.value) {
      mergedMap.set(`${newEv.ac_id.toUpperCase()}::${newEv.artifact_ref}`, newEv);
    }

    const nextClock = bumpClock(state.clock, 'A');
    const draftState: IssueMemoryState = {
      ...state,
      clock: nextClock,
      evidence: Array.from(mergedMap.values()),
      redaction_stats: {
        total_redactions: state.redaction_stats.total_redactions + cleanedEvidence.redactionCount,
        last_redacted_types:
          cleanedEvidence.redactedTypes.length > 0
            ? cleanedEvidence.redactedTypes
            : state.redaction_stats.last_redacted_types
      },
      updated_at: nowIso
    };

    const observedClock: VectorClock | undefined = input.observedClock
      ? {
          J: input.observedClock.J ?? state.clock.J,
          C: input.observedClock.C ?? state.clock.C,
          A: input.observedClock.A ?? state.clock.A
        }
      : undefined;

    if (observedClock && !compareClocks(observedClock, state.clock).is_stale_on_truth) {
      draftState.drift_flags = state.drift_flags.map((f) =>
        !f.resolved && f.clock.J <= state.clock.J && f.clock.C <= state.clock.C
          ? { ...f, resolved: true, resolved_at: nowIso }
          : f
      );
    }

    const receipt = evaluateConfidenceReceipt(draftState, {
      observedClock,
      auditor: passport,
      nowIso
    });

    draftState.last_receipt = receipt;
    const saved = await this.repo.saveIssueState(draftState);
    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][SubmitEvidence]',
      JSON.stringify({
        issueKey,
        clock: saved.clock,
        verdict: receipt.verdict,
        coverage: receipt.coverage_score,
        redactionCount: cleanedEvidence.redactionCount
      })
    );

    return {
      issue_key: issueKey,
      status: 'EVIDENCE_RECORDED' as const,
      clock: saved.clock,
      confidence_receipt: receipt,
      redaction_count: cleanedEvidence.redactionCount
    };
  }

  async resolveLoop(
    input: ResolveLoopInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(input.passport);
    const nowIso = new Date().toISOString();
    const state = await this.repo.getOrCreateIssueState(issueKey);

    const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
    if (!leaseCheck.valid) {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: leaseCheck.reason,
        clock: state.clock
      };
    }

    const nextClock = bumpClock(state.clock, 'A');
    const sanitizedSummary = redactDeep(input.resolutionSummary.trim());

    const release = input.releaseLease !== false;
    const receipt = evaluateConfidenceReceipt(
      { ...state, clock: nextClock },
      { auditor: passport, nowIso }
    );

    const reconciled = reconcileMemoryBatch(
      state.atoms,
      [
        {
          kind: 'DECISION',
          symbol: `loop.${(input.outcome ?? 'COMPLETED').toLowerCase()}`,
          scope: issueKey,
          statement: sanitizedSummary.value,
          tier: 'CORE'
        }
      ],
      passport,
      nextClock,
      nowIso,
      issueKey
    );

    const nextState: IssueMemoryState = {
      ...state,
      clock: nextClock,
      lease: release ? null : state.lease,
      atoms: reconciled.atoms,
      last_receipt: receipt,
      updated_at: nowIso
    };
    const saved = await this.repo.saveIssueState(nextState);
    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][ResolveLoop]',
      JSON.stringify({
        issueKey,
        outcome: input.outcome ?? 'COMPLETED',
        leaseReleased: release,
        clock: saved.clock,
        verdict: receipt.verdict
      })
    );

    return {
      issue_key: issueKey,
      status: 'LOOP_RESOLVED' as const,
      outcome: input.outcome ?? 'COMPLETED',
      lease_released: release,
      clock: saved.clock,
      confidence_receipt: receipt
    };
  }

  async writeShadowVerdict(
    input: WriteVerdictInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(
      input.passport ?? { client: 'rovo-shadow-reviewer', model: 'atlassian-rovo', session_id: 'rovo-audit' }
    );
    const nowIso = new Date().toISOString();
    const state = await this.repo.getOrCreateIssueState(issueKey);
    const baseReceipt = evaluateConfidenceReceipt(state, {
      observedClock: input.observedClock
        ? {
            J: input.observedClock.J ?? state.clock.J,
            C: input.observedClock.C ?? state.clock.C,
            A: input.observedClock.A ?? state.clock.A
          }
        : state.clock,
      auditor: passport,
      nowIso
    });

    const sanitizedRationale = redactDeep(input.rationale.trim()).value;
    const finalVerdict: AuditVerdict = input.verdict;
    const receipt: ConfidenceReceipt = {
      ...baseReceipt,
      verdict: finalVerdict,
      summary: `${finalVerdict}: ${sanitizedRationale} | ${baseReceipt.summary}`
    };

    const nextState: IssueMemoryState = {
      ...state,
      drift_flags:
        finalVerdict === 'PASS'
          ? state.drift_flags.map((f) => (f.resolved ? f : { ...f, resolved: true, resolved_at: nowIso }))
          : state.drift_flags,
      last_receipt: receipt,
      shadow_verdicts: [...state.shadow_verdicts, receipt],
      updated_at: nowIso
    };
    const saved = await this.repo.saveIssueState(nextState);
    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][ShadowVerdict]',
      JSON.stringify({
        issueKey,
        verdict: receipt.verdict,
        coverage: receipt.coverage_score,
        clock: saved.clock
      })
    );

    return {
      issue_key: issueKey,
      status: 'VERDICT_RECORDED' as const,
      confidence_receipt: receipt
    };
  }

  async flagDrift(
    input: FlagDriftInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(
      input.passport ?? { client: 'rovo-shadow-reviewer', model: 'atlassian-rovo', session_id: 'rovo-audit' }
    );
    const nowIso = new Date().toISOString();
    const state = await this.repo.getOrCreateIssueState(issueKey);
    const sanitizedReason = redactDeep(input.reason.trim()).value;
    const severity = input.severity ?? 'MEDIUM';
    const flag = {
      id: `drift_${issueKey}_${state.drift_flags.length + 1}`,
      reason: sanitizedReason,
      severity,
      flagged_by: passport,
      clock: { ...state.clock },
      created_at: nowIso
    };

    const nextState: IssueMemoryState = {
      ...state,
      drift_flags: [...state.drift_flags, flag],
      updated_at: nowIso
    };
    const saved = await this.repo.saveIssueState(nextState);
    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][FlagDrift]',
      JSON.stringify({
        issueKey,
        severity,
        clock: state.clock
      })
    );

    return {
      issue_key: issueKey,
      status: 'DRIFT_FLAGGED' as const,
      flag
    };
  }

  private async mirrorConfluenceAdrLinks(state: IssueMemoryState, authMode: AuthMode): Promise<void> {
    if (state.confluence_adr_refs.length === 0) return;
    const nowIso = new Date().toISOString();
    for (const ref of state.confluence_adr_refs.slice(0, 4)) {
      try {
        const existingProp = await this.atlassian.readConfluencePageProperty<ConfluenceAdrLinkState>(
          ref.page_id,
          'syncmind-adr-link-state',
          { authMode }
        );
        if (!existingProp.installed || existingProp.degraded) continue;
        const prevIssues = existingProp.value?.issues ?? {};
        const nextLinkState: ConfluenceAdrLinkState = {
          page_id: ref.page_id,
          updated_at: nowIso,
          issues: {
            ...prevIssues,
            [state.issue_key]: {
              issue_key: state.issue_key,
              verdict: state.last_receipt?.verdict ?? 'UNAUDITED',
              coverage_score: state.last_receipt?.coverage_score ?? 0,
              clock: { ...state.clock },
              drift_count: state.drift_flags.filter((f) => !f.resolved).length,
              updated_at: nowIso
            }
          }
        };
        await this.atlassian.upsertConfluencePageProperty(
          ref.page_id,
          'syncmind-adr-link-state',
          nextLinkState,
          { authMode }
        );
      } catch {
        // Non-fatal cross-product mirror when Confluence is absent or read-only
      }
    }
  }

  /**
   * Jira issue updated trigger handler (api.asApp() strictly, idempotent by payload hash).
   */
  async handleJiraIssueUpdatedEvent(event: {
    selfGenerated?: boolean;
    issue?: {
      key?: string;
      fields?: {
        summary?: string;
        status?: { name?: string };
        description?: unknown;
      };
    };
    changelog?: {
      items?: Array<{ field?: string; fromString?: string; toString?: string }>;
    };
  }): Promise<{ skipped: boolean; reason?: string; clock?: VectorClock; autopsy?: ReopenAutopsy }> {
    if (event?.selfGenerated) {
      return { skipped: true, reason: 'selfGenerated' };
    }
    const rawKey = event?.issue?.key;
    if (!rawKey) {
      return { skipped: true, reason: 'missing_issue_key' };
    }
    const issueKey = assertValidIssueKey(rawKey);
    const eventHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          key: issueKey,
          changelog: event.changelog ?? null,
          summary: event.issue?.fields?.summary ?? '',
          status: event.issue?.fields?.status?.name ?? '',
          description: event.issue?.fields?.description ?? null
        })
      )
      .digest('hex')
      .slice(0, 24);

    const state = await this.repo.getOrCreateIssueState(
      issueKey,
      event.issue?.fields?.summary ?? '',
      event.issue?.fields?.status?.name ?? 'To Do'
    );

    if (state.processed_event_hashes.includes(eventHash)) {
      console.info(
        '[SyncMind][JiraTrigger]',
        JSON.stringify({ issueKey, skipped: true, reason: 'duplicate_event_hash', clock: state.clock })
      );
      return { skipped: true, reason: 'duplicate_event_hash', clock: state.clock };
    }

    const nowIso = new Date().toISOString();
    const nextClock = bumpClock(state.clock, 'J');
    const summary = event.issue?.fields?.summary ?? state.issue_summary;
    const status = event.issue?.fields?.status?.name ?? state.issue_status;
    const extractedAcs = event.issue?.fields?.description
      ? extractAcceptanceCriteria(event.issue.fields.description)
      : state.acceptance_criteria;

    let autopsy: ReopenAutopsy | undefined;
    const statusChange = event.changelog?.items?.find((item) => item.field?.toLowerCase() === 'status');
    if (statusChange && isReopenTransition(statusChange.fromString, statusChange.toString)) {
      autopsy = buildReopenAutopsy(
        { ...state, clock: nextClock },
        statusChange.fromString ?? 'Done',
        statusChange.toString ?? status,
        nowIso
      );
    }

    const acChanged = event.changelog?.items?.some((item) =>
      ['description', 'summary'].includes((item.field ?? '').toLowerCase())
    );
    const driftFlags = [...state.drift_flags];
    if (acChanged) {
      driftFlags.push({
        id: `drift_${issueKey}_j${nextClock.J}`,
        reason: `Jira issue description/summary modified at J=${nextClock.J}.`,
        severity: 'MEDIUM',
        flagged_by: { client: 'jira-trigger', model: 'platform-event', session_id: eventHash },
        clock: nextClock,
        created_at: nowIso
      });
    }

    const nextState: IssueMemoryState = {
      ...state,
      issue_summary: summary,
      issue_status: status,
      clock: nextClock,
      acceptance_criteria: extractedAcs.length > 0 ? extractedAcs : state.acceptance_criteria,
      drift_flags: driftFlags,
      reopen_autopsies: autopsy ? [...state.reopen_autopsies, autopsy] : state.reopen_autopsies,
      processed_event_hashes: [...state.processed_event_hashes, eventHash].slice(-48),
      updated_at: nowIso
    };

    const saved = await this.repo.saveIssueState(nextState);
    console.info(
      '[SyncMind][JiraTrigger]',
      JSON.stringify({
        issueKey,
        skipped: false,
        prevClock: state.clock,
        nextClock: saved.clock,
        acChanged: Boolean(acChanged),
        autopsyId: autopsy?.autopsy_id ?? null
      })
    );
    return { skipped: false, clock: saved.clock, autopsy };
  }

  /**
   * Confluence page updated trigger handler:
   * Records `syncmind-spec-meta` without modifying Confluence XML.
   */
  async handleConfluencePageUpdatedEvent(event: {
    selfGenerated?: boolean;
    content?: {
      id?: string | number;
      title?: string;
      space?: { key?: string };
      version?: { number?: number };
    };
    linkedIssueKeys?: string[];
  }): Promise<{
    skipped: boolean;
    reason?: string;
    meta?: ConfluenceSpecMeta;
    confluence_sync?: ConfluenceSyncResult;
  }> {
    if (event?.selfGenerated) {
      return { skipped: true, reason: 'selfGenerated' };
    }
    const rawId = event?.content?.id;
    if (!rawId) {
      return { skipped: true, reason: 'missing_page_id' };
    }

    const pageId = assertValidPageId(rawId);
    const remoteProp = await this.atlassian.readConfluencePageProperty<ConfluenceSpecMeta>(
      pageId,
      'syncmind-spec-meta',
      { authMode: 'app' }
    );
    const version = Math.max(
      1,
      Number(event.content?.version?.number ?? remoteProp.page_version ?? 1)
    );
    const title = event.content?.title ?? remoteProp.page_title ?? `Confluence #${pageId}`;
    const contentHash = crypto
      .createHash('sha256')
      .update(`${pageId}:${version}:${title}`)
      .digest('hex')
      .slice(0, 20);

    const prev = (await this.repo.getConfluenceSpecMeta(pageId)) ?? remoteProp.value;
    if (prev && prev.content_hash === contentHash) {
      console.info(
        '[SyncMind][ConfluenceTrigger]',
        JSON.stringify({ pageId, version, skipped: true, reason: 'duplicate_content_hash' })
      );
      return { skipped: true, reason: 'duplicate_content_hash', meta: prev };
    }

    const nowIso = new Date().toISOString();
    const linkedIssues = Array.from(
      new Set([
        ...(prev?.linked_issues ?? []),
        ...(remoteProp.value?.linked_issues ?? []),
        ...(event.linkedIssueKeys ?? []).filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/i.test(k)).map((k) => k.toUpperCase())
      ])
    );

    const meta: ConfluenceSpecMeta = {
      page_id: pageId,
      title,
      space_key: event.content?.space?.key ?? prev?.space_key,
      version,
      updated_at: nowIso,
      content_hash: contentHash,
      linked_issues: linkedIssues
    };

    await this.repo.saveConfluenceSpecMeta(meta);
    const confluenceSync = await this.atlassian.syncConfluenceSpecMetaProperty(meta, { authMode: 'app' });

    // Best-effort same-store propagation (useful in tests/sandbox; Jira preflight reads live Confluence properties in prod)
    for (const issueKey of linkedIssues) {
      const issueState = await this.repo.getIssueState(issueKey);
      if (!issueState) continue;
      const nextClock = mergeClocks(issueState.clock, { J: 0, C: version, A: 0 });
      const refs = issueState.confluence_adr_refs.filter((r) => r.page_id !== pageId);
      refs.push(meta);
      await this.repo.saveIssueState({
        ...issueState,
        clock: nextClock,
        confluence_adr_refs: refs,
        drift_flags: [
          ...issueState.drift_flags,
          {
            id: `drift_${issueKey}_c${version}`,
            reason: `Linked Confluence spec "${title}" updated to v${version}.`,
            severity: 'HIGH',
            flagged_by: { client: 'confluence-trigger', model: 'platform-event', session_id: contentHash },
            clock: nextClock,
            created_at: nowIso
          }
        ],
        updated_at: nowIso
      });
    }

    console.info(
      '[SyncMind][ConfluenceTrigger]',
      JSON.stringify({
        pageId,
        version,
        linkedIssues,
        confluenceSyncDegraded: confluenceSync.degraded,
        confluenceSyncReason: confluenceSync.reason ?? null
      })
    );

    return { skipped: false, meta, confluence_sync: confluenceSync };
  }

  async getConfluenceBylineSummary(pageIdInput: string) {
    const pageId = assertValidPageId(pageIdInput);
    const specProp = await this.atlassian.readConfluencePageProperty<ConfluenceSpecMeta>(
      pageId,
      'syncmind-spec-meta',
      { authMode: 'user', failOnForbidden: true }
    );
    const linkProp = await this.atlassian.readConfluencePageProperty<ConfluenceAdrLinkState>(
      pageId,
      'syncmind-adr-link-state',
      { authMode: 'user', failOnForbidden: true }
    );
    const localStored = await this.repo.getConfluenceSpecMeta(pageId);
    const stored = specProp.value ?? localStored;
    const issueStatusesMap = linkProp.value?.issues ?? {};

    const linkedIssues = Array.from(
      new Set([...(stored?.linked_issues ?? []), ...Object.keys(issueStatusesMap)])
    );
    const version = specProp.page_version ?? stored?.version ?? 1;
    const title = specProp.page_title ?? stored?.title ?? `Page #${pageId}`;
    const isTracked = Boolean(stored || Object.keys(issueStatusesMap).length > 0);

    return {
      page_id: pageId,
      title,
      version,
      content_hash: stored?.content_hash ?? 'untracked',
      linked_issues: linkedIssues,
      issue_statuses: linkedIssues.map((k) => issueStatusesMap[k] ?? {
        issue_key: k,
        verdict: 'UNAUDITED' as const,
        coverage_score: 0,
        clock: { J: 1, C: version, A: 0 },
        drift_count: 0,
        updated_at: stored?.updated_at ?? new Date().toISOString()
      }),
      updated_at: stored?.updated_at ?? linkProp.value?.updated_at ?? null,
      degraded: specProp.degraded,
      sync_reason: specProp.reason,
      status_label: isTracked ? `Tracked ADR v${version}` : 'Ready to Sync'
    };
  }

  async syncConfluenceBylineSpec(pageIdInput: string, linkedIssueKey?: string) {
    const pageId = assertValidPageId(pageIdInput);
    const specProp = await this.atlassian.readConfluencePageProperty<ConfluenceSpecMeta>(
      pageId,
      'syncmind-spec-meta',
      { authMode: 'user', failOnForbidden: true }
    );
    const localStored = await this.repo.getConfluenceSpecMeta(pageId);
    const prev = specProp.value ?? localStored;
    const version = Math.max(1, specProp.page_version ?? prev?.version ?? 1);
    const title = specProp.page_title ?? prev?.title ?? `Confluence #${pageId}`;
    const validExtraIssue =
      linkedIssueKey && linkedIssueKey.trim() ? assertValidIssueKey(linkedIssueKey) : undefined;
    const linkedIssues = Array.from(
      new Set([...(prev?.linked_issues ?? []), ...(validExtraIssue ? [validExtraIssue] : [])])
    );
    const nowIso = new Date().toISOString();
    const contentHash = crypto
      .createHash('sha256')
      .update(`${pageId}:${version}:${title}`)
      .digest('hex')
      .slice(0, 20);

    const meta: ConfluenceSpecMeta = {
      page_id: pageId,
      title,
      space_key: prev?.space_key,
      version,
      updated_at: nowIso,
      content_hash: contentHash,
      linked_issues: linkedIssues
    };

    await this.repo.saveConfluenceSpecMeta(meta);
    const syncResult = await this.atlassian.syncConfluenceSpecMetaProperty(meta, { authMode: 'user' });
    const summary = await this.getConfluenceBylineSummary(pageId);
    return {
      ...summary,
      degraded: summary.degraded || syncResult.degraded,
      sync_reason: syncResult.reason ?? summary.sync_reason
    };
  }

  async getIssuePanelSnapshot(issueKey: string): Promise<{
    state: IssueMemoryState;
    lens: CompiledLens;
  }> {
    const pre = await this.preflight(
      { issueKey, role: 'human_reviewer', format: 'json', hydrateRemote: true },
      { requireUserAuth: true }
    );
    return { state: pre.state, lens: pre.compiled_lens };
  }

  async getProjectDashboard(projectKey: string): Promise<{
    project_key: string;
    issues: IssueIndexSummary[];
    stats: {
      total_issues: number;
      active_leases: number;
      total_dead_ends: number;
      drift_or_blocked: number;
      total_reopens: number;
    };
  }> {
    const validProj = assertValidProjectKey(projectKey);
    await this.atlassian.assertUserPermission({ projectKey: validProj }, ['BROWSE_PROJECTS']);

    const issues = await this.repo.listProjectIssues(validProj, 100);
    return {
      project_key: validProj,
      issues,
      stats: {
        total_issues: issues.length,
        active_leases: issues.filter((i) => Boolean(i.lease_holder)).length,
        total_dead_ends: issues.reduce((acc, i) => acc + i.dead_end_count, 0),
        drift_or_blocked: issues.filter(
          (i) => i.last_verdict === 'DRIFT' || i.last_verdict === 'BLOCKED'
        ).length,
        total_reopens: issues.reduce((acc, i) => acc + i.reopen_count, 0)
      }
    };
  }
}
