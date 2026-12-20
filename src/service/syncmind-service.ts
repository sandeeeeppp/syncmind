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
  maskLeaseToken,
  mergeClocks,
  reconcileMemoryBatch,
  redactDeep,
  redactString,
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

export interface RecordHumanMemoryNoteInput {
  issueKey: string;
  kind: 'NEGATIVE_KNOWLEDGE' | 'DECISION' | 'CONTRACT';
  symbol: string;
  scope: string;
  statement: string;
  failure_reason?: string;
  supersedes_id?: string;
  explicit_invalidate?: boolean;
  passport?: Partial<AgentPassport>;
}

export interface SubmitHumanEvidenceInput {
  issueKey: string;
  evidence: Array<{
    ac_id: string;
    claim: string;
    artifact_ref: string;
    test_command?: string;
    test_result: 'PASS' | 'FAIL' | 'SKIPPED';
    confidence?: number;
  }>;
  passport?: Partial<AgentPassport>;
}

export interface ResolvePolarityConflictInput {
  issueKey: string;
  resolution: 'KEEP_NEW' | 'KEEP_EXISTING' | 'INVALIDATE_BOTH';
  new_atom_id: string;
  existing_atom_id: string;
  passport?: Partial<AgentPassport>;
}

export interface PostReceiptCommentInput {
  issueKey: string;
  markdown?: string;
}

export function buildConfidenceReceiptAdf(
  issueKey: string,
  state: IssueMemoryState,
  receipt: ConfidenceReceipt,
  customMarkdown?: string
): { adf: Record<string, unknown>; redactionCount: number; redactedTypes: string[] } {
  const types = new Set<string>();
  let redactionCount = 0;

  const scrub = (text: string): string => {
    const res = redactString(text);
    redactionCount += res.redactionCount;
    for (const t of res.redactedTypes) types.add(t);
    return res.value;
  };

  const titleText = scrub(
    `SyncMind Confidence Receipt · ${issueKey} (${receipt.verdict} — ${receipt.coverage_score}%)`
  );
  const summaryText = scrub(receipt.summary);
  const clockMeta = `Vector Clock: (J:${receipt.clock_at_audit.J}, C:${receipt.clock_at_audit.C}, A:${receipt.clock_at_audit.A}) · Auditor: ${receipt.auditor.client}/${receipt.auditor.model}`;

  const content: Array<Record<string, unknown>> = [
    {
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: titleText }]
    },
    {
      type: 'paragraph',
      content: [{ type: 'text', text: summaryText }]
    },
    {
      type: 'paragraph',
      content: [{ type: 'text', text: scrub(clockMeta), marks: [{ type: 'code' }] }]
    }
  ];

  if (receipt.ac_matrix.length > 0) {
    content.push({
      type: 'bulletList',
      content: receipt.ac_matrix.map((row) => ({
        type: 'listItem',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: scrub(`${row.ac_id} [${row.status} · ${Math.round(row.confidence * 100)}%]: `),
                marks: [{ type: 'strong' }]
              },
              {
                type: 'text',
                text: scrub(
                  `${row.requirement}${row.evidence_refs.length ? ` (Evidence: ${row.evidence_refs.join(', ')})` : ''}`
                )
              }
            ]
          }
        ]
      }))
    });
  }

  const deadEnds = state.atoms.filter((a) => a.status === 'DO_NOT_RETRY');
  if (deadEnds.length > 0) {
    content.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `Known Dead-Ends to Avoid (${deadEnds.length}): `,
          marks: [{ type: 'strong' }]
        },
        {
          type: 'text',
          text: scrub(deadEnds.map((d) => `${d.symbol}: ${d.failure_reason ?? d.statement}`).join(' | '))
        }
      ]
    });
  }

  if (customMarkdown && customMarkdown.trim()) {
    const scrubbedMd = scrub(customMarkdown.trim());
    content.push({
      type: 'codeBlock',
      attrs: { language: 'markdown' },
      content: [{ type: 'text', text: scrubbedMd }]
    });
  }

  return {
    adf: {
      type: 'doc',
      version: 1,
      content
    },
    redactionCount,
    redactedTypes: Array.from(types)
  };
}

const VERDICT_SEVERITY: Record<AuditVerdict | 'UNAUDITED', number> = {
  PASS: 0,
  UNAUDITED: 1,
  DRIFT: 2,
  BLOCKED: 3
};

function stricterVerdict(a: AuditVerdict, b: AuditVerdict): AuditVerdict {
  return (VERDICT_SEVERITY[a] ?? 0) >= (VERDICT_SEVERITY[b] ?? 0) ? a : b;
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
    let state = persistedExisting ?? (await this.repo.getOrCreateIssueState(issueKey));
    let twgStatus: { used: boolean; fallback_reason?: string } = { used: false };
    let confluenceStatus: ConfluenceSyncResult | undefined;

    if (input.hydrateRemote !== false) {
      const remote = await this.atlassian.hydrateIssueGraph(issueKey);
      twgStatus = { used: remote.twg_used, fallback_reason: remote.twg_fallback_reason };
      const nowIso = new Date().toISOString();
      const hydratedConfMetas: ConfluenceSpecMeta[] = [];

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
          hydratedConfMetas.push(confMeta);
        }
      }

      const applyHydrationToState = (target: IssueMemoryState): { next: IssueMemoryState; changed: boolean } => {
        const next: IssueMemoryState = {
          ...target,
          confluence_adr_refs: [...target.confluence_adr_refs],
          drift_flags: [...target.drift_flags]
        };
        let changed = false;

        if (remote.summary && remote.summary !== next.issue_summary) {
          next.issue_summary = remote.summary;
          changed = true;
        }
        if (remote.status && remote.status !== next.issue_status) {
          next.issue_status = remote.status;
          changed = true;
        }
        if (remote.acceptance_criteria.length > 0) {
          const acChanged =
            JSON.stringify(remote.acceptance_criteria) !== JSON.stringify(next.acceptance_criteria);
          if (acChanged) {
            next.acceptance_criteria = remote.acceptance_criteria;
            changed = true;
          }
        }
        if (remote.neighbors.length > 0) {
          const normNeighborSig = (items: typeof remote.neighbors) =>
            JSON.stringify(
              items.map((n) => ({
                key: n.key,
                type: n.type,
                relation: n.relation,
                hop: n.hop,
                title: n.title,
                source: n.source
              }))
            );
          if (normNeighborSig(remote.neighbors) !== normNeighborSig(next.neighbors)) {
            next.neighbors = remote.neighbors;
            changed = true;
          }
        }

        for (const confMeta of hydratedConfMetas) {
          const existingRefIdx = next.confluence_adr_refs.findIndex((r) => r.page_id === confMeta.page_id);
          if (existingRefIdx === -1) {
            next.confluence_adr_refs.push(confMeta);
            next.clock = bumpClock(next.clock, 'C', confMeta.version);
            changed = true;
          } else if (confMeta.version > next.confluence_adr_refs[existingRefIdx].version) {
            next.confluence_adr_refs[existingRefIdx] = confMeta;
            next.clock = bumpClock(next.clock, 'C', confMeta.version);
            next.drift_flags.push({
              id: `drift_${issueKey}_c${confMeta.version}`,
              reason: `Linked Confluence spec "${confMeta.title ?? confMeta.page_id}" updated to v${confMeta.version}.`,
              severity: 'HIGH',
              flagged_by: { client: 'confluence-sync', model: 'content-property', session_id: confMeta.content_hash },
              clock: { ...next.clock },
              created_at: nowIso
            });
            changed = true;
          }
        }

        return { next, changed };
      };

      if (options.readOnly) {
        state = applyHydrationToState(state).next;
      } else {
        const updated = await this.repo.updateIssueState<boolean>(issueKey, (latest, { isNew }) => {
          const { next, changed } = applyHydrationToState(latest);
          if (!changed && !isNew) {
            return { commit: false, result: false };
          }
          next.updated_at = nowIso;
          return { commit: true, nextState: next, result: true };
        });
        state = updated.state;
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

    const safeStateCopy: IssueMemoryState = {
      ...state,
      lease: maskLeaseToken(state.lease)
    };

    return {
      issue_key: issueKey,
      clock: state.clock,
      state: safeStateCopy,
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

    type CheckpointMutateResult =
      | {
          status: 'LEASE_CONFLICT';
          reason?: string;
          clock: VectorClock;
          active_lease: ReturnType<typeof maskLeaseToken>;
        }
      | {
          status: 'CHECKPOINT_RECORDED';
          checkpoint_id: string;
          clock: VectorClock;
          reconciliations: ReturnType<typeof reconcileMemoryBatch>['events'];
          redaction_count: number;
          drift_warning: {
            stale_dimensions: Array<'J' | 'C' | 'A'>;
            relation: string;
            message: string;
          } | null;
        };

    const { result } = await this.repo.updateIssueState<CheckpointMutateResult>(
      issueKey,
      (state) => {
        const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
        if (!leaseCheck.valid) {
          return {
            commit: false,
            result: {
              status: 'LEASE_CONFLICT',
              reason: leaseCheck.reason,
              clock: state.clock,
              active_lease: maskLeaseToken(state.lease)
            }
          };
        }

        let driftWarning: {
          stale_dimensions: Array<'J' | 'C' | 'A'>;
          relation: string;
          message: string;
        } | null = null;

        if (input.observedClock) {
          const cmp = compareClocks(
            {
              J: input.observedClock.J ?? 0,
              C: input.observedClock.C ?? 0,
              A: input.observedClock.A ?? 0
            },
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
          summary: String(input.summary ?? '').trim(),
          files_touched: (Array.isArray(input.filesTouched) ? input.filesTouched : []).slice(0, 40),
          next_step: String(input.nextStep ?? '').trim()
        });

        const conflictEvents = reconciled.events.filter((e) => e.op === 'CONFLICT');
        const conflictFlags = conflictEvents.map((ce, idx) => ({
          id: `drift_${issueKey}_conflict_a${nextClock.A}_${idx}`,
          reason: `Polarity conflict on ${ce.normalized_key}: ${ce.reason}`,
          severity: 'HIGH' as const,
          flagged_by: passport,
          clock: nextClock,
          created_at: nowIso
        }));

        // Resolve prior _conflict_ drift flags for normalized_keys whose conflict was cleanly superseded in this checkpoint
        const resolvedKeys = new Set(
          reconciled.events
            .filter((e) => e.op === 'UPDATE' || e.op === 'INVALIDATE')
            .map((e) => e.normalized_key)
        );
        const stillConflictedKeys = new Set(
          reconciled.atoms
            .filter(
              (a) =>
                (a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY') &&
                Boolean(a.conflicts_with_id) &&
                reconciled.atoms.some(
                  (b) =>
                    b.id === a.conflicts_with_id &&
                    (b.status === 'ACTIVE' || b.status === 'DO_NOT_RETRY')
                )
            )
            .map((a) => a.normalized_key)
        );
        for (const ce of conflictEvents) {
          stillConflictedKeys.add(ce.normalized_key);
        }

        const updatedDriftFlags = state.drift_flags.map((f) => {
          if (f.resolved || !f.id.includes('_conflict_')) return f;
          const matchingKey = Array.from(resolvedKeys).find(
            (nk) => !stillConflictedKeys.has(nk) && f.reason.startsWith(`Polarity conflict on ${nk}:`)
          );
          return matchingKey ? { ...f, resolved: true, resolved_at: nowIso } : f;
        });

        const checkpointId = `cp_${issueKey}_a${nextClock.A}`;
        const nextState: IssueMemoryState = {
          ...state,
          clock: nextClock,
          atoms: reconciled.atoms,
          drift_flags: [...updatedDriftFlags, ...conflictFlags],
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
              new Set([
                ...state.redaction_stats.last_redacted_types,
                ...reconciled.redactedTypes,
                ...sanitizedMeta.redactedTypes
              ])
            )
          },
          updated_at: nowIso
        };

        return {
          commit: true,
          nextState,
          result: {
            status: 'CHECKPOINT_RECORDED',
            checkpoint_id: checkpointId,
            clock: nextClock,
            reconciliations: reconciled.events,
            redaction_count: reconciled.redactionCount + sanitizedMeta.redactionCount,
            drift_warning: driftWarning
          }
        };
      }
    );

    if (result.status === 'LEASE_CONFLICT') {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: result.reason,
        clock: result.clock,
        active_lease: result.active_lease
      };
    }

    console.info(
      '[SyncMind][Checkpoint]',
      JSON.stringify({
        issueKey,
        checkpointId: result.checkpoint_id,
        clock: result.clock,
        redactionCount: result.redaction_count,
        staleDims: result.drift_warning?.stale_dimensions ?? []
      })
    );

    return {
      issue_key: issueKey,
      status: 'CHECKPOINT_RECORDED' as const,
      checkpoint_id: result.checkpoint_id,
      clock: result.clock,
      reconciliations: result.reconciliations,
      redaction_count: result.redaction_count,
      drift_warning: result.drift_warning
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

    type SubmitEvidenceResult =
      | { status: 'LEASE_CONFLICT'; reason?: string; clock: VectorClock }
      | {
          status: 'EVIDENCE_RECORDED';
          clock: VectorClock;
          confidence_receipt: ConfidenceReceipt;
          redaction_count: number;
        };

    const { state: saved, result } = await this.repo.updateIssueState<SubmitEvidenceResult>(
      issueKey,
      (state) => {
        const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
        if (!leaseCheck.valid) {
          return {
            commit: false,
            result: {
              status: 'LEASE_CONFLICT',
              reason: leaseCheck.reason,
              clock: state.clock
            }
          };
        }

        const rawList = Array.isArray(input.evidence) ? input.evidence : [];
        const cleanedEvidence = redactDeep(
          rawList
            .filter((ev) => ev && typeof ev === 'object' && String(ev.ac_id ?? '').trim())
            .map((ev) => ({
              ...ev,
              ac_id: String(ev.ac_id).trim().toUpperCase(),
              claim: String(ev.claim ?? ''),
              artifact_ref: String(ev.artifact_ref ?? '').trim() || 'unreferenced-artifact',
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
            !f.resolved &&
            !f.id.includes('_conflict_') &&
            f.clock.J <= state.clock.J &&
            f.clock.C <= state.clock.C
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
        return {
          commit: true,
          nextState: draftState,
          result: {
            status: 'EVIDENCE_RECORDED',
            clock: nextClock,
            confidence_receipt: receipt,
            redaction_count: cleanedEvidence.redactionCount
          }
        };
      }
    );

    if (result.status === 'LEASE_CONFLICT') {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: result.reason,
        clock: result.clock
      };
    }

    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][SubmitEvidence]',
      JSON.stringify({
        issueKey,
        clock: saved.clock,
        verdict: result.confidence_receipt.verdict,
        coverage: result.confidence_receipt.coverage_score,
        redactionCount: result.redaction_count
      })
    );

    return {
      issue_key: issueKey,
      status: 'EVIDENCE_RECORDED' as const,
      clock: result.clock,
      confidence_receipt: result.confidence_receipt,
      redaction_count: result.redaction_count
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
    const release = input.releaseLease !== false;

    type ResolveResult =
      | { status: 'LEASE_CONFLICT'; reason?: string; clock: VectorClock }
      | {
          status: 'LOOP_RESOLVED';
          outcome: 'COMPLETED' | 'HANDOFF' | 'BLOCKED';
          lease_released: boolean;
          clock: VectorClock;
          confidence_receipt: ConfidenceReceipt;
        };

    const { state: saved, result } = await this.repo.updateIssueState<ResolveResult>(
      issueKey,
      (state) => {
        const leaseCheck = validateCooperativeLease(state.lease, passport, input.leaseToken, nowIso);
        if (!leaseCheck.valid) {
          return {
            commit: false,
            result: {
              status: 'LEASE_CONFLICT',
              reason: leaseCheck.reason,
              clock: state.clock
            }
          };
        }

        const nextClock = bumpClock(state.clock, 'A');
        const sanitizedSummary = redactDeep(String(input.resolutionSummary ?? '').trim());

        const reconciled = reconcileMemoryBatch(
          state.atoms,
          [
            {
              kind: 'DECISION',
              symbol: `loop.${(input.outcome ?? 'COMPLETED').toLowerCase()}`,
              scope: issueKey,
              statement: sanitizedSummary.value || 'Loop resolved',
              tier: 'CORE'
            }
          ],
          passport,
          nextClock,
          nowIso,
          issueKey
        );

        const draftState: IssueMemoryState = {
          ...state,
          clock: nextClock,
          lease: release ? null : state.lease,
          atoms: reconciled.atoms,
          redaction_stats: {
            total_redactions:
              state.redaction_stats.total_redactions +
              sanitizedSummary.redactionCount +
              reconciled.redactionCount,
            last_redacted_types: Array.from(
              new Set([
                ...state.redaction_stats.last_redacted_types,
                ...sanitizedSummary.redactedTypes,
                ...reconciled.redactedTypes
              ])
            )
          },
          updated_at: nowIso
        };

        const receipt = evaluateConfidenceReceipt(draftState, { auditor: passport, nowIso });
        draftState.last_receipt = receipt;

        return {
          commit: true,
          nextState: draftState,
          result: {
            status: 'LOOP_RESOLVED',
            outcome: input.outcome ?? 'COMPLETED',
            lease_released: release,
            clock: nextClock,
            confidence_receipt: receipt
          }
        };
      }
    );

    if (result.status === 'LEASE_CONFLICT') {
      return {
        issue_key: issueKey,
        status: 'LEASE_CONFLICT' as const,
        reason: result.reason,
        clock: result.clock
      };
    }

    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][ResolveLoop]',
      JSON.stringify({
        issueKey,
        outcome: result.outcome,
        leaseReleased: result.lease_released,
        clock: saved.clock,
        verdict: result.confidence_receipt.verdict
      })
    );

    return {
      issue_key: issueKey,
      status: 'LOOP_RESOLVED' as const,
      outcome: result.outcome,
      lease_released: result.lease_released,
      clock: result.clock,
      confidence_receipt: result.confidence_receipt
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

    const { state: saved, result: receipt } = await this.repo.updateIssueState<ConfidenceReceipt>(
      issueKey,
      (state) => {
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

        const sanitizedRationale = redactDeep(String(input.rationale ?? '').trim()).value;
        const requestedVerdict: AuditVerdict =
          input.verdict && Object.prototype.hasOwnProperty.call(VERDICT_SEVERITY, input.verdict)
            ? input.verdict
            : baseReceipt.verdict;
        const finalVerdict: AuditVerdict = stricterVerdict(baseReceipt.verdict, requestedVerdict);
        const clampNote =
          finalVerdict !== requestedVerdict
            ? ` [clamped from requested ${requestedVerdict} by deterministic kernel]`
            : '';
        const nextReceipt: ConfidenceReceipt = {
          ...baseReceipt,
          verdict: finalVerdict,
          summary: `${finalVerdict}: ${sanitizedRationale}${clampNote} | ${baseReceipt.summary}`
        };

        const canResolveDriftFlags = baseReceipt.verdict === 'PASS' && finalVerdict === 'PASS';
        const nextState: IssueMemoryState = {
          ...state,
          drift_flags: canResolveDriftFlags
            ? state.drift_flags.map((f) => (f.resolved ? f : { ...f, resolved: true, resolved_at: nowIso }))
            : state.drift_flags,
          last_receipt: nextReceipt,
          shadow_verdicts: [...state.shadow_verdicts, nextReceipt],
          updated_at: nowIso
        };

        return { commit: true, nextState, result: nextReceipt };
      }
    );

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
    const sanitizedReason = redactDeep(String(input.reason ?? '').trim()).value;
    const severity = input.severity ?? 'MEDIUM';

    const { state: saved, result: flag } = await this.repo.updateIssueState(issueKey, (state) => {
      const nextFlag = {
        id: `drift_${issueKey}_${state.drift_flags.length + 1}`,
        reason: sanitizedReason,
        severity,
        flagged_by: passport,
        clock: { ...state.clock },
        created_at: nowIso
      };
      return {
        commit: true,
        nextState: {
          ...state,
          drift_flags: [...state.drift_flags, nextFlag],
          updated_at: nowIso
        },
        result: nextFlag
      };
    });

    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    console.info(
      '[SyncMind][FlagDrift]',
      JSON.stringify({
        issueKey,
        severity,
        clock: saved.clock
      })
    );

    return {
      issue_key: issueKey,
      status: 'DRIFT_FLAGGED' as const,
      flag
    };
  }

  /**
   * Dedicated Human-UI service path for Moment 1 inline composer (+ Dead-End / + Decision).
   * Intentionally bypasses validateCooperativeLease (since UI masks lease tokens) while bumping clock A,
   * recording a jira-ui passport, scrubbing secrets, and preserving full DO_NOT_RETRY & polarity checks.
   */
  async recordHumanMemoryNote(
    input: RecordHumanMemoryNoteInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const kind =
      input.kind === 'NEGATIVE_KNOWLEDGE' || input.kind === 'CONTRACT' ? input.kind : 'DECISION';
    const symbol = String(input.symbol ?? '').trim();
    const scope = String(input.scope ?? '').trim() || issueKey;
    const statement = String(input.statement ?? '').trim();
    if (!symbol || !statement) {
      throw new Error('Both symbol and statement are required to record a working-memory note.');
    }

    const passport = sanitizePassport(
      input.passport ?? { client: 'jira-ui', model: 'human-composer', session_id: 'ui-user' }
    );
    const nowIso = new Date().toISOString();

    type NoteResult = {
      status: 'RECORDED' | 'CONFLICT';
      clock: VectorClock;
      reconciliations: ReturnType<typeof reconcileMemoryBatch>['events'];
      redaction_count: number;
      redacted_types: string[];
      conflicts: Array<{ atom_id: string; target_id?: string; reason: string }>;
    };

    const { state: saved, result } = await this.repo.updateIssueState<NoteResult>(
      issueKey,
      (state) => {
        const nextClock = bumpClock(state.clock, 'A');
        const atomInput: IncomingAtomInput = {
          kind,
          symbol,
          scope,
          statement,
          tier: 'CORE',
          ...(input.failure_reason ? { failure_reason: String(input.failure_reason).trim() } : {}),
          ...(input.supersedes_id ? { supersedes_id: String(input.supersedes_id).trim() } : {}),
          ...(input.explicit_invalidate === true ? { explicit_invalidate: true } : {})
        };

        const reconciled = reconcileMemoryBatch(
          state.atoms,
          [atomInput],
          passport,
          nextClock,
          nowIso,
          issueKey
        );

        const conflictEvents = reconciled.events.filter((e) => e.op === 'CONFLICT');
        const conflictFlags = conflictEvents.map((ce, idx) => ({
          id: `drift_${issueKey}_conflict_a${nextClock.A}_${idx}`,
          reason: `Polarity conflict on ${ce.normalized_key}: ${ce.reason}`,
          severity: 'HIGH' as const,
          flagged_by: passport,
          clock: nextClock,
          created_at: nowIso
        }));

        const resolvedKeys = new Set(
          reconciled.events
            .filter((e) => e.op === 'UPDATE' || e.op === 'INVALIDATE')
            .map((e) => e.normalized_key)
        );
        const stillConflictedKeys = new Set(
          reconciled.atoms
            .filter(
              (a) =>
                (a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY') &&
                Boolean(a.conflicts_with_id) &&
                reconciled.atoms.some(
                  (b) =>
                    b.id === a.conflicts_with_id &&
                    (b.status === 'ACTIVE' || b.status === 'DO_NOT_RETRY')
                )
            )
            .map((a) => a.normalized_key)
        );
        for (const ce of conflictEvents) {
          stillConflictedKeys.add(ce.normalized_key);
        }

        const updatedDriftFlags = state.drift_flags.map((f) => {
          if (f.resolved || !f.id.includes('_conflict_')) return f;
          const matchingKey = Array.from(resolvedKeys).find(
            (nk) => !stillConflictedKeys.has(nk) && f.reason.startsWith(`Polarity conflict on ${nk}:`)
          );
          return matchingKey ? { ...f, resolved: true, resolved_at: nowIso } : f;
        });

        const nextState: IssueMemoryState = {
          ...state,
          clock: nextClock,
          atoms: reconciled.atoms,
          drift_flags: [...updatedDriftFlags, ...conflictFlags],
          redaction_stats: {
            total_redactions: state.redaction_stats.total_redactions + reconciled.redactionCount,
            last_redacted_types: Array.from(
              new Set([
                ...state.redaction_stats.last_redacted_types,
                ...reconciled.redactedTypes
              ])
            )
          },
          updated_at: nowIso
        };

        return {
          commit: true,
          nextState,
          result: {
            status: conflictEvents.length > 0 ? 'CONFLICT' : 'RECORDED',
            clock: nextClock,
            reconciliations: reconciled.events,
            redaction_count: reconciled.redactionCount,
            redacted_types: reconciled.redactedTypes,
            conflicts: conflictEvents.map((e) => ({
              atom_id: e.atom_id,
              target_id: e.target_id,
              reason: e.reason
            }))
          }
        };
      }
    );

    const safeState: IssueMemoryState = { ...saved, lease: maskLeaseToken(saved.lease) };
    return {
      issue_key: issueKey,
      ...result,
      state: safeState
    };
  }

  /**
   * Dedicated Human-UI service path for Moment 1 inline composer (+ Evidence).
   * Scrubs secrets, merges AC evidence, bumps clock A, and recomputes Confidence Receipt.
   */
  async submitHumanEvidence(
    input: SubmitHumanEvidenceInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const passport = sanitizePassport(
      input.passport ?? { client: 'jira-ui', model: 'human-composer', session_id: 'ui-user' }
    );
    const nowIso = new Date().toISOString();

    const rawList = Array.isArray(input.evidence) ? input.evidence : [];
    const validInput = rawList.filter((ev) => ev && typeof ev === 'object' && String(ev.ac_id ?? '').trim());
    if (validInput.length === 0) {
      throw new Error('At least one valid evidence item with an ac_id is required.');
    }

    type HumanEvidenceResult = {
      clock: VectorClock;
      confidence_receipt: ConfidenceReceipt;
      redaction_count: number;
    };

    const { state: saved, result } = await this.repo.updateIssueState<HumanEvidenceResult>(
      issueKey,
      (state) => {
        const cleanedEvidence = redactDeep(
          validInput.map((ev) => {
            const testResult: 'PASS' | 'FAIL' | 'SKIPPED' =
              ev.test_result === 'FAIL' || ev.test_result === 'SKIPPED' ? ev.test_result : 'PASS';
            const defaultConf = testResult === 'PASS' ? 0.95 : testResult === 'SKIPPED' ? 0.5 : 0.2;
            const parsedConf =
              typeof ev.confidence === 'number' && Number.isFinite(ev.confidence)
                ? Math.max(0, Math.min(1, ev.confidence))
                : defaultConf;
            return {
              ac_id: String(ev.ac_id).trim().toUpperCase(),
              claim: String(ev.claim ?? '').trim() || 'Verified from Jira Issue Panel',
              artifact_ref: String(ev.artifact_ref ?? '').trim() || 'jira-ui-verification',
              ...(ev.test_command ? { test_command: String(ev.test_command).trim() } : {}),
              test_result: testResult,
              confidence: parsedConf,
              submitted_at: nowIso,
              passport
            } satisfies EvidenceItem;
          })
        );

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
            last_redacted_types: Array.from(
              new Set([
                ...state.redaction_stats.last_redacted_types,
                ...cleanedEvidence.redactedTypes
              ])
            )
          },
          updated_at: nowIso
        };

        const receipt = evaluateConfidenceReceipt(draftState, {
          observedClock: nextClock,
          auditor: passport,
          nowIso
        });
        draftState.last_receipt = receipt;

        return {
          commit: true,
          nextState: draftState,
          result: {
            clock: nextClock,
            confidence_receipt: receipt,
            redaction_count: cleanedEvidence.redactionCount
          }
        };
      }
    );

    await this.mirrorConfluenceAdrLinks(saved, options.requireUserAuth ? 'user' : 'app');

    return {
      issue_key: issueKey,
      status: 'EVIDENCE_RECORDED' as const,
      clock: result.clock,
      confidence_receipt: result.confidence_receipt,
      redaction_count: result.redaction_count,
      state: { ...saved, lease: maskLeaseToken(saved.lease) }
    };
  }

  /**
   * Atom-ID-scoped polarity conflict resolver.
   * Enforces the DO_NOT_RETRY immutability invariant: a DO_NOT_RETRY guardrail cannot be
   * superseded or invalidated by a non-NEGATIVE_KNOWLEDGE directive.
   */
  async resolvePolarityConflict(
    input: ResolvePolarityConflictInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    }

    const newAtomId = String(input.new_atom_id ?? '').trim();
    const existingAtomId = String(input.existing_atom_id ?? '').trim();
    const resolution = input.resolution;
    const nowIso = new Date().toISOString();

    type ConflictResolveResult = {
      resolved: boolean;
      rejected_reason?: string;
      clock: VectorClock;
    };

    const { state: saved, result } = await this.repo.updateIssueState<ConflictResolveResult>(
      issueKey,
      (state) => {
        const newAtom = state.atoms.find((a) => a.id === newAtomId);
        const existingAtom = state.atoms.find((a) => a.id === existingAtomId);

        if (!newAtom || !existingAtom) {
          return {
            commit: false,
            result: {
              resolved: false,
              rejected_reason: 'One or both conflicting atoms could not be found in issue state.',
              clock: state.clock
            }
          };
        }

        if (
          resolution === 'KEEP_NEW' &&
          existingAtom.status === 'DO_NOT_RETRY' &&
          newAtom.kind !== 'NEGATIVE_KNOWLEDGE'
        ) {
          return {
            commit: false,
            result: {
              resolved: false,
              rejected_reason:
                'DO_NOT_RETRY guardrail cannot be superseded by non-NEGATIVE_KNOWLEDGE',
              clock: state.clock
            }
          };
        }

        if (
          resolution === 'INVALIDATE_BOTH' &&
          ((existingAtom.status === 'DO_NOT_RETRY' && newAtom.kind !== 'NEGATIVE_KNOWLEDGE') ||
            (newAtom.status === 'DO_NOT_RETRY' && existingAtom.kind !== 'NEGATIVE_KNOWLEDGE'))
        ) {
          return {
            commit: false,
            result: {
              resolved: false,
              rejected_reason:
                'DO_NOT_RETRY guardrail cannot be invalidated by non-NEGATIVE_KNOWLEDGE conflict resolution',
              clock: state.clock
            }
          };
        }

        const nextClock = bumpClock(state.clock, 'A');
        const nextAtoms = state.atoms.map((atom) => {
          if (resolution === 'KEEP_EXISTING') {
            if (atom.id === newAtomId) {
              return {
                ...atom,
                status: 'SUPERSEDED' as const,
                invalid_at: nowIso,
                conflicts_with_id: undefined
              };
            }
            if (atom.id === existingAtomId && atom.conflicts_with_id === newAtomId) {
              return { ...atom, conflicts_with_id: undefined };
            }
          } else if (resolution === 'KEEP_NEW') {
            if (atom.id === existingAtomId) {
              return {
                ...atom,
                status: 'SUPERSEDED' as const,
                invalid_at: nowIso,
                conflicts_with_id: undefined
              };
            }
            if (atom.id === newAtomId && atom.conflicts_with_id === existingAtomId) {
              return { ...atom, conflicts_with_id: undefined };
            }
          } else if (resolution === 'INVALIDATE_BOTH') {
            if (atom.id === newAtomId || atom.id === existingAtomId) {
              return {
                ...atom,
                status: 'INVALIDATED' as const,
                invalid_at: nowIso,
                conflicts_with_id: undefined
              };
            }
          }
          return atom;
        });

        const affectedKeys = new Set([existingAtom.normalized_key, newAtom.normalized_key]);
        const stillConflictedKeys = new Set(
          nextAtoms
            .filter(
              (a) =>
                (a.status === 'ACTIVE' || a.status === 'DO_NOT_RETRY') &&
                Boolean(a.conflicts_with_id) &&
                nextAtoms.some(
                  (b) =>
                    b.id === a.conflicts_with_id &&
                    (b.status === 'ACTIVE' || b.status === 'DO_NOT_RETRY')
                )
            )
            .map((a) => a.normalized_key)
        );

        const nextDriftFlags = state.drift_flags.map((f) => {
          if (f.resolved || !f.id.includes('_conflict_')) return f;
          const matchingKey = Array.from(affectedKeys).find(
            (nk) => !stillConflictedKeys.has(nk) && f.reason.startsWith(`Polarity conflict on ${nk}:`)
          );
          return matchingKey ? { ...f, resolved: true, resolved_at: nowIso } : f;
        });

        return {
          commit: true,
          nextState: {
            ...state,
            clock: nextClock,
            atoms: nextAtoms,
            drift_flags: nextDriftFlags,
            updated_at: nowIso
          },
          result: {
            resolved: true,
            clock: nextClock
          }
        };
      }
    );

    return {
      issue_key: issueKey,
      resolved: result.resolved,
      ...(result.rejected_reason ? { rejected_reason: result.rejected_reason } : {}),
      clock: result.clock,
      state: { ...saved, lease: maskLeaseToken(saved.lease) }
    };
  }

  /**
   * Posts a redacted Jira Cloud REST v3 Atlassian Document Format (ADF) Confidence Receipt comment
   * using api.asUser(), gated on BROWSE_PROJECTS + ADD_COMMENTS.
   */
  async postReceiptComment(
    input: PostReceiptCommentInput,
    options: { requireUserAuth?: boolean } = {}
  ) {
    const issueKey = assertValidIssueKey(input.issueKey);
    if (options.requireUserAuth) {
      await this.atlassian.assertUserPermission({ issueKey }, ['BROWSE_PROJECTS', 'ADD_COMMENTS']);
    }

    const state = await this.repo.getOrCreateIssueState(issueKey);
    const receipt =
      state.last_receipt ??
      evaluateConfidenceReceipt(state, {
        observedClock: state.clock,
        auditor: { client: 'jira-ui', model: 'human-composer', session_id: 'receipt-comment' }
      });

    const { adf, redactionCount } = buildConfidenceReceiptAdf(
      issueKey,
      state,
      receipt,
      input.markdown
    );

    if (!this.atlassian.postIssueComment) {
      return {
        issue_key: issueKey,
        posted: false,
        redaction_count: redactionCount
      };
    }

    const postRes = await this.atlassian.postIssueComment(issueKey, adf);
    return {
      issue_key: issueKey,
      posted: postRes.posted,
      ...(postRes.comment_id ? { comment_id: postRes.comment_id } : {}),
      ...(postRes.comment_url ? { comment_url: postRes.comment_url } : {}),
      redaction_count: redactionCount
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
   * Jira issue updated trigger handler (api.asApp() strictly, idempotent by payload hash, OCC-safe).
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

    const nowIso = new Date().toISOString();
    const { result } = await this.repo.updateIssueState<{
      skipped: boolean;
      reason?: string;
      prevClock?: VectorClock;
      clock?: VectorClock;
      acChanged?: boolean;
      autopsy?: ReopenAutopsy;
    }>(
      issueKey,
      (state) => {
        if (state.processed_event_hashes.includes(eventHash)) {
          return {
            commit: false,
            result: { skipped: true, reason: 'duplicate_event_hash', clock: state.clock }
          };
        }

        const nextClock = bumpClock(state.clock, 'J');
        const summary = event.issue?.fields?.summary ?? state.issue_summary;
        const status = event.issue?.fields?.status?.name ?? state.issue_status;
        const extractedAcs = event.issue?.fields?.description
          ? extractAcceptanceCriteria(event.issue.fields.description)
          : state.acceptance_criteria;

        let autopsy: ReopenAutopsy | undefined;
        const statusChange = event.changelog?.items?.find(
          (item) => item.field?.toLowerCase() === 'status'
        );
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

        return {
          commit: true,
          nextState,
          result: {
            skipped: false,
            prevClock: state.clock,
            clock: nextClock,
            acChanged: Boolean(acChanged),
            autopsy
          }
        };
      },
      {
        defaultSummary: event.issue?.fields?.summary ?? '',
        defaultStatus: event.issue?.fields?.status?.name ?? 'To Do'
      }
    );

    if (result.skipped) {
      console.info(
        '[SyncMind][JiraTrigger]',
        JSON.stringify({ issueKey, skipped: true, reason: result.reason, clock: result.clock })
      );
      return { skipped: true, reason: result.reason, clock: result.clock };
    }

    console.info(
      '[SyncMind][JiraTrigger]',
      JSON.stringify({
        issueKey,
        skipped: false,
        prevClock: result.prevClock,
        nextClock: result.clock,
        acChanged: result.acChanged,
        autopsyId: result.autopsy?.autopsy_id ?? null
      })
    );
    return { skipped: false, clock: result.clock, autopsy: result.autopsy };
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

    // Best-effort same-store propagation using OCC so concurrent Jira/agent writes are never overwritten
    for (const issueKey of linkedIssues) {
      await this.repo.updateIssueState(issueKey, (issueState, { isNew }) => {
        if (isNew) return { commit: false, result: null };
        const nextClock = mergeClocks(issueState.clock, { J: 0, C: version, A: 0 });
        const refs = issueState.confluence_adr_refs.filter((r) => r.page_id !== pageId);
        refs.push(meta);
        return {
          commit: true,
          nextState: {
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
          },
          result: null
        };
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
