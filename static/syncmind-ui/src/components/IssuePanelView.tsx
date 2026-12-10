import React, { useEffect, useState } from 'react';
import { invoke, rovo } from '@forge/bridge';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  GitFork,
  History,
  Info,
  Lock,
  LockOpen,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  XCircle
} from 'lucide-react';
import type {
  CompiledLens,
  ConfidenceReceipt,
  IssueMemoryState,
  LensFormat,
  NeighborCollision,
  RoleLens
} from '../types';
import {
  buildHandoffTimelineNodes,
  extractActiveConflicts,
  getIssueClarityBanner,
  getPlainVerdictLabel,
  previewSecretRedaction
} from '../utils/clarity';
import { BlastRadiusSvg } from './BlastRadiusSvg';
import {
  ActorBadgeIcon,
  CoverageRing,
  SyncMindMark,
  Tooltip,
  useCopiedKey
} from './UiPrimitives';

interface IssuePanelResponse {
  issue_key: string;
  state: IssueMemoryState;
  lens: CompiledLens;
  collisions?: NeighborCollision[];
  twg_status: { used: boolean; fallback_reason?: string };
  confluence_status?: {
    installed: boolean;
    degraded: boolean;
    page_id: string;
    version?: number;
    title?: string;
  } | null;
  can_edit?: boolean;
  can_comment?: boolean;
}

interface RecordNoteResponse {
  issue_key: string;
  status: 'RECORDED' | 'CONFLICT';
  clock: { J: number; C: number; A: number };
  redaction_count: number;
  redacted_types: string[];
  conflicts: Array<{ atom_id: string; target_id?: string; reason: string }>;
  state: IssueMemoryState;
}

interface SubmitEvidenceUiResponse {
  issue_key: string;
  status: 'EVIDENCE_RECORDED';
  clock: { J: number; C: number; A: number };
  confidence_receipt: ConfidenceReceipt;
  redaction_count: number;
  state: IssueMemoryState;
}

interface ResolveConflictUiResponse {
  issue_key: string;
  resolved: boolean;
  rejected_reason?: string;
  clock: { J: number; C: number; A: number };
  state: IssueMemoryState;
}

interface PostCommentResponse {
  issue_key: string;
  posted: boolean;
  comment_id?: string;
  comment_url?: string;
  redaction_count: number;
}

interface IssuePanelViewProps {
  issueKey: string;
}

type ComposerMode = null | 'dead-end' | 'decision' | 'evidence';

function verdictPillClass(verdict?: string | null): string {
  if (verdict === 'PASS') return 'sm-pill sm-pill-pass';
  if (verdict === 'DRIFT') return 'sm-pill sm-pill-drift';
  if (verdict === 'BLOCKED') return 'sm-pill sm-pill-blocked';
  return 'sm-pill sm-pill-neutral';
}

function formatRemainingLease(expiresAt: string, nowMs: number): string {
  const diffSec = Math.floor((Date.parse(expiresAt) - nowMs) / 1000);
  if (Number.isNaN(diffSec)) return expiresAt;
  if (diffSec <= 0) return 'Expired (available to claim)';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs}s remaining`;
}

function buildPrReceiptMarkdown(
  issueKey: string,
  state: IssueMemoryState,
  receipt: ConfidenceReceipt
): string {
  const lines = [
    `### SyncMind Confidence Receipt · ${issueKey} (${receipt.verdict} — ${receipt.coverage_score}%)`,
    `- **Vector Clock:** \`(J:${receipt.clock_at_audit.J}, C:${receipt.clock_at_audit.C}, A:${receipt.clock_at_audit.A})\``,
    `- **Auditor:** \`${receipt.auditor.client}/${receipt.auditor.model}\``,
    `- **Summary:** ${receipt.summary}`,
    '',
    '| AC | Requirement | Status | Confidence | Evidence |',
    '|---|---|---|---|---|',
    ...receipt.ac_matrix.map(
      (r) =>
        `| ${r.ac_id} | ${r.requirement.replace(/\|/g, '/')} | ${r.status} | ${Math.round(r.confidence * 100)}% | ${r.evidence_refs.join(', ') || '—'} |`
    )
  ];
  const deadEnds = state.atoms.filter((a) => a.status === 'DO_NOT_RETRY');
  if (deadEnds.length > 0) {
    lines.push(
      '',
      `> **Known Dead-Ends to Avoid (${deadEnds.length}):** ` +
        deadEnds.map((d) => `${d.symbol}: ${d.failure_reason ?? d.statement}`).join(' | ')
    );
  }
  return lines.join('\n');
}

export const IssuePanelView: React.FC<IssuePanelViewProps> = ({ issueKey }) => {
  const [role, setRole] = useState<RoleLens>('human_reviewer');
  const [format, setFormat] = useState<LensFormat>('json');
  const [data, setData] = useState<IssuePanelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [previewAutopsy, setPreviewAutopsy] = useState<
    IssueMemoryState['reopen_autopsies'][number] | null
  >(null);
  const { copiedKey, markCopied } = useCopiedKey();

  // Moment 1 Inline Composer state
  const [composerMode, setComposerMode] = useState<ComposerMode>(null);
  const [noteSymbol, setNoteSymbol] = useState('');
  const [noteScope, setNoteScope] = useState('');
  const [noteStatement, setNoteStatement] = useState('');
  const [noteFailureReason, setNoteFailureReason] = useState('');
  const [decisionKind, setDecisionKind] = useState<'DECISION' | 'CONTRACT'>('DECISION');

  // Evidence composer state
  const [evidenceAcId, setEvidenceAcId] = useState('AC-1');
  const [evidenceClaim, setEvidenceClaim] = useState('');
  const [evidenceArtifactRef, setEvidenceArtifactRef] = useState('');
  const [evidenceTestCommand, setEvidenceTestCommand] = useState('');
  const [evidenceTestResult, setEvidenceTestResult] = useState<'PASS' | 'FAIL' | 'SKIPPED'>('PASS');

  const loadPanel = async (selectedRole = role, selectedFormat = format) => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<IssuePanelResponse>('getIssuePanelData', {
        issueKey,
        role: selectedRole,
        format: selectedFormat
      });
      setData(res);
      if (res.state.acceptance_criteria.length > 0) {
        setEvidenceAcId((prev) =>
          res.state.acceptance_criteria.some((ac) => ac.id === prev)
            ? prev
            : res.state.acceptance_criteria[0].id
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SyncMind issue panel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPanel(role, format);
  }, [issueKey, role, format]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const copyText = async (key: string, label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardFallback(null);
      markCopied(key);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setClipboardFallback({ label, text });
      setNotice(`${label} displayed below (clipboard unavailable in iframe — select & copy).`);
    }
  };

  const resetComposerForms = () => {
    setNoteSymbol('');
    setNoteScope('');
    setNoteStatement('');
    setNoteFailureReason('');
    setEvidenceClaim('');
    setEvidenceArtifactRef('');
    setEvidenceTestCommand('');
    setEvidenceTestResult('PASS');
  };

  const openComposerMode = (mode: Exclude<ComposerMode, null>) => {
    setError(null);
    setComposerMode((prev) => (prev === mode ? null : mode));
  };

  const handleSubmitNote = async (e: React.FormEvent, mode: 'dead-end' | 'decision') => {
    e.preventDefault();
    if (!noteSymbol.trim() || !noteStatement.trim()) {
      setError('Please enter both a topic/symbol and a clear statement.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const kind = mode === 'dead-end' ? 'NEGATIVE_KNOWLEDGE' : decisionKind;
      const res = await invoke<RecordNoteResponse>('recordIssueMemoryNote', {
        issueKey,
        kind,
        symbol: noteSymbol.trim(),
        scope: noteScope.trim() || issueKey,
        statement: noteStatement.trim(),
        ...(mode === 'dead-end' && noteFailureReason.trim()
          ? { failure_reason: noteFailureReason.trim() }
          : {})
      });
      setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      await loadPanel(role, format);
      resetComposerForms();
      setComposerMode(null);
      if (res.status === 'CONFLICT') {
        setNotice(
          `Contradictory directive detected (${res.conflicts.length}). Choose how to resolve it in the Conflict card below.`
        );
      } else {
        const scrubNote =
          res.redaction_count > 0
            ? ` (${res.redaction_count} secret(s) automatically redacted before saving)`
            : '';
        setNotice(
          mode === 'dead-end'
            ? `Saved dead-end guardrail to ticket memory${scrubNote}.`
            : `Saved ${kind.toLowerCase()} to ticket memory${scrubNote}.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save working-memory note.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidenceAcId.trim() || !evidenceClaim.trim()) {
      setError('Please specify an Acceptance Criterion ID and verification claim.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<SubmitEvidenceUiResponse>('submitIssueEvidenceUi', {
        issueKey,
        evidence: [
          {
            ac_id: evidenceAcId.trim().toUpperCase(),
            claim: evidenceClaim.trim(),
            artifact_ref: evidenceArtifactRef.trim() || 'jira-ui-verification',
            ...(evidenceTestCommand.trim() ? { test_command: evidenceTestCommand.trim() } : {}),
            test_result: evidenceTestResult
          }
        ]
      });
      setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      await loadPanel(role, format);
      resetComposerForms();
      setComposerMode(null);
      const scrubNote =
        res.redaction_count > 0 ? ` (${res.redaction_count} secret(s) redacted)` : '';
      setNotice(
        `Evidence recorded for ${evidenceAcId.trim().toUpperCase()} — Verification now ${res.confidence_receipt.coverage_score}% (${getPlainVerdictLabel(res.confidence_receipt.verdict)})${scrubNote}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record AC evidence.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveConflict = async (
    resolution: 'KEEP_NEW' | 'KEEP_EXISTING' | 'INVALIDATE_BOTH',
    newAtomId: string,
    existingAtomId: string
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<ResolveConflictUiResponse>('resolvePolarityConflictUi', {
        issueKey,
        resolution,
        new_atom_id: newAtomId,
        existing_atom_id: existingAtomId
      });
      if (!res.resolved) {
        setError(res.rejected_reason ?? 'Conflict resolution was rejected by safety guardrails.');
      } else {
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
        await loadPanel(role, format);
        setNotice(`Conflict resolved (${resolution.replace(/_/g, ' ').toLowerCase()}).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve polarity conflict.');
    } finally {
      setBusy(false);
    }
  };

  const handlePostReceiptComment = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const markdown =
        receipt && state ? buildPrReceiptMarkdown(issueKey, state, receipt) : undefined;
      const res = await invoke<PostCommentResponse>('postReceiptCommentToJira', {
        issueKey,
        ...(markdown ? { markdown } : {})
      });
      if (res.posted) {
        const scrubNote =
          res.redaction_count > 0 ? ` (${res.redaction_count} secret(s) scrubbed)` : '';
        setNotice(
          `Confidence Receipt posted to Jira comments${res.comment_id ? ` (#${res.comment_id})` : ''}${scrubNote}.`
        );
      } else {
        setError('Unable to post receipt comment to Jira. Check ADD_COMMENTS permission.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post receipt comment to Jira.');
    } finally {
      setBusy(false);
    }
  };

  const handleShadowAudit = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await invoke('runShadowAuditLocal', { issueKey });
      await loadPanel(role, format);
      let msg = 'Deterministic Shadow Reviewer Confidence Receipt updated.';
      try {
        const enabled = await rovo.isEnabled();
        if (enabled) {
          await rovo.open({
            type: 'forge',
            agentName: 'SyncMind Shadow Reviewer',
            agentKey: 'syncmind-shadow-reviewer',
            prompt: `Audit ${issueKey} AC-to-Evidence Confidence Receipt against Jira Acceptance Criteria and linked Confluence ADR.`
          });
          msg = 'Confidence Receipt updated & Rovo Shadow Reviewer opened.';
        } else {
          msg = 'Confidence Receipt updated locally (Rovo Chat is disabled on this site).';
        }
      } catch {
        msg = 'Confidence Receipt updated locally.';
      }
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shadow audit failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseLease = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await invoke('releaseIssueLease', { issueKey });
      await loadPanel(role, format);
      setNotice('Active agent lock released.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to release lock.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAutopsy = async (persist: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await invoke<{
        autopsy: IssueMemoryState['reopen_autopsies'][number];
        preview?: boolean;
      }>('triggerReopenAutopsy', {
        issueKey,
        fromStatus: 'Done',
        toStatus: data?.state.issue_status ?? 'Reopened',
        preview: !persist
      });
      setPreviewAutopsy(res.autopsy);
      if (persist) {
        await loadPanel(role, format);
        setNotice('Reopen root-cause review saved to ticket history.');
      } else {
        setNotice('Reopen root-cause preview computed (dry run).');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autopsy failed.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return <div className="sm-shell">Loading SyncMind for {issueKey}...</div>;
  }

  const state = data?.state;
  const lens = data?.lens;
  const collisions = data?.collisions ?? [];
  const receipt = state?.last_receipt;
  const canEdit = data?.can_edit !== false;
  const canComment = data?.can_comment !== false;
  const deadEnds = (state?.atoms ?? []).filter((a) => a.status === 'DO_NOT_RETRY');
  const activeDecisions = (state?.atoms ?? []).filter(
    (a) => a.status === 'ACTIVE' && (a.kind === 'DECISION' || a.kind === 'CONTRACT')
  );
  const unresolvedDrifts = (state?.drift_flags ?? []).filter((d) => !d.resolved);
  const activeConflicts = extractActiveConflicts(state);
  const timelineNodes = buildHandoffTimelineNodes(state, nowMs);

  const activeUnexpiredLease =
    state?.lease &&
    (Number.isNaN(Date.parse(state.lease.expires_at)) || Date.parse(state.lease.expires_at) > nowMs)
      ? state.lease
      : null;

  const leaseStale =
    Boolean(state?.lease) &&
    (state!.lease!.clock_at_acquire.J < state!.clock.J ||
      state!.lease!.clock_at_acquire.C < state!.clock.C);

  const clarityBanner = getIssueClarityBanner(state, collisions, leaseStale);

  const liveRedaction =
    composerMode === 'evidence'
      ? previewSecretRedaction([evidenceClaim, evidenceArtifactRef, evidenceTestCommand])
      : composerMode
        ? previewSecretRedaction([noteSymbol, noteScope, noteStatement, noteFailureReason])
        : { count: 0, types: [], badgeText: '' };

  const progressClass =
    receipt?.verdict === 'PASS'
      ? 'sm-progress-pass'
      : receipt?.verdict === 'BLOCKED'
        ? 'sm-progress-blocked'
        : receipt?.verdict === 'DRIFT'
          ? 'sm-progress-warn'
          : '';

  const lensText =
    lens?.format === 'toon' && lens.toon_blocks
      ? `${lens.core_summary}\n\n${Object.values(lens.toon_blocks).join('\n\n')}`
      : JSON.stringify(lens ?? {}, null, 2);

  const displayedAutopsy =
    previewAutopsy ??
    (state && state.reopen_autopsies.length > 0
      ? state.reopen_autopsies[state.reopen_autopsies.length - 1]
      : null);

  return (
    <div className="sm-shell">
      {/* Zone 1 — Compact Issue Command Header */}
      <div className="sm-header">
        <div>
          <div className="sm-title-group">
            <SyncMindMark size={20} />
            <h2 className="sm-title">SyncMind · {issueKey}</h2>
            <span className={verdictPillClass(receipt?.verdict)}>
              {getPlainVerdictLabel(receipt?.verdict)}
            </span>
            {!canEdit && <span className="sm-pill sm-pill-neutral">Read-Only</span>}
          </div>
          <p className="sm-subtitle">
            {state?.issue_summary ||
              'Shared Dead-End Memory · Live Spec-Change Guard · Verified Requirement Proofs'}
          </p>
        </div>

        <div className="sm-actions">
          <Tooltip content="Filter working memory lens by reviewer, coding agent, or spec-drift focus." align="end">
            <select
              className="sm-select"
              aria-label="Audience View"
              value={role}
              onChange={(e) => setRole(e.target.value as RoleLens)}
            >
              <option value="human_reviewer">View: Reviewer</option>
              <option value="implementer">View: Implementer</option>
              <option value="model_handoff">View: Agent Handoff</option>
              <option value="pm_drift">View: Spec Check</option>
            </select>
          </Tooltip>

          <Tooltip
            content={
              canEdit
                ? 'Evaluate Acceptance Criteria against submitted proofs and open Rovo Shadow Reviewer.'
                : 'Jira Edit Issues permission is required to run an audit.'
            }
            align="end"
          >
            <button
              className="sm-btn sm-btn-primary"
              disabled={busy || !canEdit}
              onClick={handleShadowAudit}
            >
              <ShieldCheck size={14} strokeWidth={2} />
              Run Shadow Audit
            </button>
          </Tooltip>

          <Tooltip content="Sync latest Jira ACs, linked Confluence specs, and agent checkpoints." align="end">
            <button
              className="sm-btn"
              disabled={busy || loading}
              onClick={() => void loadPanel(role, format)}
            >
              <RefreshCw size={13} strokeWidth={2} />
              Refresh
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Transient Feedback Notices */}
      <AnimatePresence initial={false}>
        {error && (
          <motion.div
            key="sm-error"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="sm-banner sm-banner-error"
          >
            <XCircle size={15} className="sm-banner-icon" />
            <span>{error}</span>
          </motion.div>
        )}
        {notice && (
          <motion.div
            key="sm-notice"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="sm-banner sm-banner-info"
          >
            <CheckCircle2 size={15} className="sm-banner-icon" />
            <span>{notice}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {clipboardFallback && (
        <div className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title">
            <span>{clipboardFallback.label} (Select &amp; Copy)</span>
            <button className="sm-btn sm-btn-compact" onClick={() => setClipboardFallback(null)}>
              Dismiss
            </button>
          </div>
          <pre className="sm-code">{clipboardFallback.text}</pre>
        </div>
      )}

      {/* Zone 2 — Unified Above-the-Fold Hero Strip (Coverage + Status + Active Lock) */}
      <div className="sm-hero-strip">
        <div className="sm-hero-cell">
          <div className="sm-hero-metric-row">
            <CoverageRing score={receipt?.coverage_score ?? 0} verdict={receipt?.verdict} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="sm-section-title" data-testid="clarity-checklist-heading">
                Acceptance Criteria Verification
              </div>
              <progress
                data-testid="ac-progress-bar"
                className={`sm-progress ${progressClass}`}
                max={100}
                value={receipt?.coverage_score ?? 0}
                aria-label="Acceptance Criteria Coverage"
              />
              <div className="sm-meta-text">
                {state?.acceptance_criteria.length ?? 0} requirement(s) · {deadEnds.length}{' '}
                dead-end(s) saved
              </div>
            </div>
          </div>
        </div>

        <div className="sm-hero-cell">
          <div
            data-testid="clarity-status-banner"
            className={`sm-banner sm-banner-inline ${
              clarityBanner.tone === 'blocked'
                ? 'sm-banner-error'
                : clarityBanner.tone === 'drift'
                  ? 'sm-banner-drift'
                  : clarityBanner.tone === 'pass'
                    ? 'sm-banner-pass'
                    : 'sm-banner-info'
            }`}
          >
            {clarityBanner.tone === 'pass' ? (
              <CheckCircle2 size={15} className="sm-banner-icon" />
            ) : clarityBanner.tone === 'blocked' || clarityBanner.tone === 'drift' ? (
              <AlertTriangle size={15} className="sm-banner-icon" />
            ) : (
              <Info size={15} className="sm-banner-icon" />
            )}
            <div>
              <strong>{clarityBanner.headline}</strong>
              {clarityBanner.detail && <div className="sm-subtitle">{clarityBanner.detail}</div>}
            </div>
          </div>
        </div>

        <div className="sm-hero-cell">
          <div className="sm-composer-bar">
            <span className="sm-section-title" data-testid="clarity-lock-heading">
              <span
                className={`sm-status-dot ${
                  activeUnexpiredLease
                    ? leaseStale
                      ? 'sm-status-dot-warn'
                      : 'sm-status-dot-live'
                    : 'sm-status-dot-idle'
                }`}
              />
              Who Is Working on This Ticket
            </span>
            {state?.lease && canEdit && (
              <Tooltip content="Release this cooperative lock so another coding agent can claim the ticket." align="end">
                <button
                  className="sm-btn sm-btn-danger sm-btn-compact"
                  disabled={busy}
                  onClick={handleReleaseLease}
                >
                  <LockOpen size={12} /> Release Lock
                </button>
              </Tooltip>
            )}
          </div>
          {state?.lease ? (
            <div>
              <div className="sm-timeline-actor">
                <ActorBadgeIcon actor={state.lease.holder.client} />
                <span>
                  {state.lease.holder.client} / {state.lease.holder.model}
                </span>
              </div>
              <div className="sm-meta-text">
                {state.lease.intent} · {formatRemainingLease(state.lease.expires_at, nowMs)}
              </div>
            </div>
          ) : (
            <div className="sm-subtitle">
              Unlocked — any IDE agent or teammate can claim this ticket.
            </div>
          )}
        </div>
      </div>

      {/* Zone 3 — Moment 1 Inline Composer Bar */}
      <div data-testid="inline-composer" className="sm-card sm-card-white sm-mb-12">
        <div className="sm-composer-bar">
          <div>
            <span className="sm-section-title">Add to Shared Ticket Memory</span>
            <span className="sm-meta-text" style={{ marginLeft: 8 }}>
              Shared instantly with Cursor, Claude Code, Antigravity &amp; Rovo · 11-rule secret guard active
            </span>
          </div>
          <div className="sm-actions">
            <Tooltip
              content={
                canEdit
                  ? 'Save a failed approach permanently so future agents never repeat it.'
                  : 'Jira Edit Issues permission required.'
              }
            >
              <button
                type="button"
                data-testid="composer-btn-dead-end"
                className={`sm-btn ${composerMode === 'dead-end' ? 'sm-btn-danger' : ''}`}
                disabled={!canEdit || busy}
                onClick={() => openComposerMode('dead-end')}
              >
                <Ban size={13} /> + Dead-End
              </button>
            </Tooltip>

            <Tooltip
              content={
                canEdit
                  ? 'Pin a technical decision or contract rule (contradictions auto-flagged).'
                  : 'Jira Edit Issues permission required.'
              }
            >
              <button
                type="button"
                data-testid="composer-btn-decision"
                className={`sm-btn ${composerMode === 'decision' ? 'sm-btn-primary' : ''}`}
                disabled={!canEdit || busy}
                onClick={() => openComposerMode('decision')}
              >
                <BookmarkCheck size={13} /> + Decision
              </button>
            </Tooltip>

            <Tooltip
              content={
                canEdit
                  ? 'Attach test or review proof to an Acceptance Criterion to update coverage.'
                  : 'Jira Edit Issues permission required.'
              }
              align="end"
            >
              <button
                type="button"
                data-testid="composer-btn-evidence"
                className={`sm-btn ${composerMode === 'evidence' ? 'sm-btn-primary' : ''}`}
                disabled={!canEdit || busy}
                onClick={() => openComposerMode('evidence')}
              >
                <ClipboardCheck size={13} /> + Evidence
              </button>
            </Tooltip>
          </div>
        </div>

        {!canEdit && (
          <p className="sm-subtitle" style={{ marginTop: 6 }}>
            Read-only access — Jira <strong>Edit Issues</strong> permission is required to record
            dead-ends, decisions, or verification evidence.
          </p>
        )}

        <AnimatePresence initial={false}>
          {composerMode && (
            <motion.div
              key={composerMode}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={{ overflow: 'hidden' }}
            >
              {activeUnexpiredLease && (
                <div className="sm-banner sm-banner-info" style={{ marginTop: 10, marginBottom: 0 }}>
                  <Lock size={14} className="sm-banner-icon" />
                  <span>
                    Advisory:{' '}
                    <strong>
                      {activeUnexpiredLease.holder.client}/{activeUnexpiredLease.holder.model}
                    </strong>{' '}
                    currently holds an active lock. Your human note will be recorded safely alongside
                    their session.
                  </span>
                </div>
              )}

              {liveRedaction.count > 0 && (
                <div
                  data-testid="redaction-preview-badge"
                  className="sm-banner sm-banner-drift"
                  style={{ marginTop: 10, marginBottom: 0 }}
                >
                  <ShieldAlert size={15} className="sm-banner-icon" />
                  <span>
                    <strong>Secret Guard Active:</strong> {liveRedaction.badgeText}
                  </span>
                </div>
              )}

              {composerMode === 'dead-end' && (
                <form
                  data-testid="composer-form-dead-end"
                  className="sm-composer-form"
                  onSubmit={(e) => void handleSubmitNote(e, 'dead-end')}
                >
                  <div className="sm-form-row">
                    <input
                      className="sm-field"
                      name="symbol"
                      placeholder="Topic or symbol (e.g. redis.session)"
                      value={noteSymbol}
                      onChange={(e) => setNoteSymbol(e.target.value)}
                      required
                    />
                    <input
                      className="sm-field"
                      name="scope"
                      placeholder={`File or scope (default: ${issueKey})`}
                      value={noteScope}
                      onChange={(e) => setNoteScope(e.target.value)}
                    />
                  </div>
                  <textarea
                    className="sm-textarea"
                    name="statement"
                    rows={2}
                    placeholder="What failed and must not be retried?"
                    value={noteStatement}
                    onChange={(e) => setNoteStatement(e.target.value)}
                    required
                  />
                  <input
                    className="sm-field"
                    name="failure_reason"
                    placeholder="Optional failure reason or error details"
                    value={noteFailureReason}
                    onChange={(e) => setNoteFailureReason(e.target.value)}
                  />
                  <div className="sm-actions">
                    <button type="submit" className="sm-btn sm-btn-danger" disabled={busy}>
                      <Ban size={13} /> Save Dead-End Guardrail
                    </button>
                    <button
                      type="button"
                      className="sm-btn sm-btn-subtle"
                      onClick={() => setComposerMode(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {composerMode === 'decision' && (
                <form
                  data-testid="composer-form-decision"
                  className="sm-composer-form"
                  onSubmit={(e) => void handleSubmitNote(e, 'decision')}
                >
                  <div className="sm-form-row">
                    <select
                      className="sm-select"
                      name="kind"
                      aria-label="Note Kind"
                      value={decisionKind}
                      onChange={(e) => setDecisionKind(e.target.value as 'DECISION' | 'CONTRACT')}
                    >
                      <option value="DECISION">Decision</option>
                      <option value="CONTRACT">Contract / Invariant</option>
                    </select>
                    <input
                      className="sm-field"
                      name="symbol"
                      placeholder="Topic or symbol (e.g. oauth.pkce)"
                      value={noteSymbol}
                      onChange={(e) => setNoteSymbol(e.target.value)}
                      required
                    />
                    <input
                      className="sm-field"
                      name="scope"
                      placeholder={`File or scope (default: ${issueKey})`}
                      value={noteScope}
                      onChange={(e) => setNoteScope(e.target.value)}
                    />
                  </div>
                  <textarea
                    className="sm-textarea"
                    name="statement"
                    rows={2}
                    placeholder="Describe the architectural decision or contract rule..."
                    value={noteStatement}
                    onChange={(e) => setNoteStatement(e.target.value)}
                    required
                  />
                  <div className="sm-actions">
                    <button type="submit" className="sm-btn sm-btn-primary" disabled={busy}>
                      <BookmarkCheck size={13} /> Save Decision
                    </button>
                    <button
                      type="button"
                      className="sm-btn sm-btn-subtle"
                      onClick={() => setComposerMode(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {composerMode === 'evidence' && (
                <form
                  data-testid="composer-form-evidence"
                  className="sm-composer-form"
                  onSubmit={(e) => void handleSubmitEvidence(e)}
                >
                  <div className="sm-form-row">
                    {(state?.acceptance_criteria.length ?? 0) > 0 ? (
                      <select
                        className="sm-select"
                        name="ac_id"
                        aria-label="Acceptance Criterion"
                        value={evidenceAcId}
                        onChange={(e) => setEvidenceAcId(e.target.value)}
                      >
                        {state!.acceptance_criteria.map((ac) => (
                          <option key={ac.id} value={ac.id}>
                            {ac.id} — {ac.text.slice(0, 60)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="sm-field"
                        name="ac_id"
                        placeholder="AC-1"
                        value={evidenceAcId}
                        onChange={(e) => setEvidenceAcId(e.target.value)}
                        required
                      />
                    )}
                    <select
                      className="sm-select"
                      name="test_result"
                      aria-label="Verification Result"
                      value={evidenceTestResult}
                      onChange={(e) =>
                        setEvidenceTestResult(e.target.value as 'PASS' | 'FAIL' | 'SKIPPED')
                      }
                    >
                      <option value="PASS">PASS</option>
                      <option value="FAIL">FAIL</option>
                      <option value="SKIPPED">SKIPPED</option>
                    </select>
                    <input
                      className="sm-field"
                      name="artifact_ref"
                      placeholder="Proof reference (e.g. tests/auth.test.ts#L42)"
                      value={evidenceArtifactRef}
                      onChange={(e) => setEvidenceArtifactRef(e.target.value)}
                    />
                  </div>
                  <textarea
                    className="sm-textarea"
                    name="statement"
                    rows={2}
                    placeholder="What was verified for this Acceptance Criterion?"
                    value={evidenceClaim}
                    onChange={(e) => setEvidenceClaim(e.target.value)}
                    required
                  />
                  <input
                    className="sm-field"
                    name="test_command"
                    placeholder="Optional command run (e.g. npm test)"
                    value={evidenceTestCommand}
                    onChange={(e) => setEvidenceTestCommand(e.target.value)}
                  />
                  <div className="sm-actions">
                    <button type="submit" className="sm-btn sm-btn-primary" disabled={busy}>
                      <ClipboardCheck size={13} /> Record Verification Proof
                    </button>
                    <button
                      type="button"
                      className="sm-btn sm-btn-subtle"
                      onClick={() => setComposerMode(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Zone 4 — Conditional High-Priority Guards */}
      {activeConflicts.length > 0 && (
        <div data-testid="polarity-conflict-card" className="sm-card sm-banner-drift sm-mb-12">
          <div className="sm-card-title">
            <span className="sm-section-title">
              <AlertTriangle size={15} /> Contradictory Directives Detected ({activeConflicts.length})
            </span>
            <span className="sm-pill sm-pill-blocked">CONFLICT GUARD</span>
          </div>
          <ul className="sm-list">
            {activeConflicts.map((pair) => (
              <li key={pair.key} className="sm-list-item">
                <div className="sm-title-group sm-m0-mb8">
                  <strong>
                    {pair.existingAtom.symbol} ({pair.existingAtom.scope})
                  </strong>
                  {pair.protectsDeadEnd && (
                    <span className="sm-pill sm-pill-blocked">Protected Dead-End Guardrail</span>
                  )}
                </div>
                <div className="sm-conflict-diff">
                  <div className="sm-diff-box sm-diff-box-existing">
                    <div className="sm-meta-text">EXISTING DIRECTIVE</div>
                    <div>{pair.existingAtom.statement}</div>
                  </div>
                  <div className="sm-diff-box sm-diff-box-new">
                    <div className="sm-meta-text">NEW DIRECTIVE</div>
                    <div>{pair.newAtom.statement}</div>
                  </div>
                </div>
                <div className="sm-actions">
                  <Tooltip
                    content={
                      pair.protectsDeadEnd
                        ? 'Blocked: saved dead-ends cannot be overridden by a regular decision.'
                        : 'Supersede the older directive and keep the new one active.'
                    }
                  >
                    <button
                      type="button"
                      data-testid="conflict-resolve-keep-new"
                      className="sm-btn sm-btn-primary sm-btn-compact"
                      disabled={busy || !canEdit}
                      onClick={() =>
                        void handleResolveConflict('KEEP_NEW', pair.newAtom.id, pair.existingAtom.id)
                      }
                    >
                      Keep New
                    </button>
                  </Tooltip>
                  <Tooltip content="Discard the conflicting new entry and preserve the existing directive.">
                    <button
                      type="button"
                      data-testid="conflict-resolve-keep-existing"
                      className="sm-btn sm-btn-compact"
                      disabled={busy || !canEdit}
                      onClick={() =>
                        void handleResolveConflict(
                          'KEEP_EXISTING',
                          pair.newAtom.id,
                          pair.existingAtom.id
                        )
                      }
                    >
                      Keep Existing
                    </button>
                  </Tooltip>
                  <Tooltip content="Invalidate both conflicting entries (protected dead-ends remain safeguarded).">
                    <button
                      type="button"
                      data-testid="conflict-resolve-invalidate"
                      className="sm-btn sm-btn-danger sm-btn-compact"
                      disabled={busy || !canEdit}
                      onClick={() =>
                        void handleResolveConflict(
                          'INVALIDATE_BOTH',
                          pair.newAtom.id,
                          pair.existingAtom.id
                        )
                      }
                    >
                      Invalidate Both
                    </button>
                  </Tooltip>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(leaseStale || unresolvedDrifts.length > 0) && (
        <div className="sm-banner sm-banner-drift">
          <AlertTriangle size={15} className="sm-banner-icon" />
          <div>
            <strong>Live Spec-Change Guard:</strong>{' '}
            {leaseStale
              ? 'The active coding session started before the latest Jira or Confluence spec edit. '
              : ''}
            {unresolvedDrifts.length > 0
              ? `${unresolvedDrifts.length} open spec alert(s): ${unresolvedDrifts[unresolvedDrifts.length - 1].reason}`
              : ''}
          </div>
        </div>
      )}

      {collisions.length > 0 && (
        <div className="sm-card sm-banner-error sm-mb-12">
          <div className="sm-card-title">
            <span className="sm-section-title">
              <ShieldAlert size={15} /> Sibling Ticket Conflicts ({collisions.length})
            </span>
            <span className="sm-pill sm-pill-blocked">CROSS-TICKET GUARD</span>
          </div>
          <ul className="sm-list">
            {collisions.map((col) => (
              <li key={col.id} className="sm-list-item sm-dead-end">
                <strong>
                  {col.neighbor_key} ({col.hop}-hop · {col.kind})
                </strong>
                <div>{col.summary}</div>
                {col.local_statement && col.neighbor_statement && (
                  <div className="sm-subtitle">
                    Local: &quot;{col.local_statement}&quot; vs Neighbor: &quot;
                    {col.neighbor_statement}&quot;
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Zone 5 — Visual Agent Handoff Timeline Strip */}
      <div className="sm-card sm-card-white sm-mb-12">
        <div className="sm-card-title">
          <span className="sm-section-title">
            <GitFork size={14} /> Agent Handoff Timeline
          </span>
          <span className="sm-meta-text">{timelineNodes.length} recorded step(s)</span>
        </div>
        <div data-testid="handoff-timeline-strip" className="sm-timeline-strip">
          {timelineNodes.length === 0 ? (
            <div className="sm-empty-state" style={{ width: '100%' }}>
              <GitFork size={14} />
              <span>
                No agent checkpoints or active locks yet. Handoffs across Cursor, Claude Code,
                Antigravity, and reviewers appear chronologically here as work progresses.
              </span>
            </div>
          ) : (
            timelineNodes.map((node, idx) => (
              <React.Fragment key={node.id}>
                <div
                  className={`sm-timeline-node ${node.isActiveLock ? 'sm-timeline-node-active' : ''}`}
                >
                  <div className="sm-composer-bar">
                    <span className="sm-timeline-actor">
                      <ActorBadgeIcon actor={node.actorLabel} />
                      <span>{node.actorLabel}</span>
                    </span>
                    <span
                      className={
                        node.isActiveLock ? 'sm-pill sm-pill-pass' : 'sm-pill sm-pill-brand'
                      }
                    >
                      {node.stepBadge}
                    </span>
                  </div>
                  <div className="sm-timeline-summary">{node.summary}</div>
                  {node.nextStep && <div className="sm-meta-text">Next: {node.nextStep}</div>}
                </div>
                {idx < timelineNodes.length - 1 && (
                  <div className="sm-timeline-arrow" aria-hidden="true">
                    <ArrowRight size={15} />
                  </div>
                )}
              </React.Fragment>
            ))
          )}
        </div>
      </div>

      {/* Zone 6 — Focused 2-Column Workspace (Proof & Map | Memory & Autopsy) */}
      <div className="sm-workspace-grid">
        {/* Left Column: Verification Receipt + Linked Tickets Map */}
        <div className="sm-col-stack">
          <div className="sm-card sm-card-white">
            <div className="sm-card-title">
              <span className="sm-section-title">
                <ShieldCheck size={15} /> Shadow Audit Receipt
              </span>
              <div className="sm-actions">
                <Tooltip
                  content={
                    canComment
                      ? 'Post a secret-scrubbed Atlassian Document Format (ADF) receipt directly to Jira comments.'
                      : 'Jira Add Comments permission required.'
                  }
                  align="end"
                >
                  <button
                    type="button"
                    data-testid="post-jira-comment-btn"
                    className="sm-btn sm-btn-primary sm-btn-compact"
                    disabled={busy || !canComment}
                    onClick={() => void handlePostReceiptComment()}
                  >
                    <MessageSquarePlus size={13} /> Post Receipt to Jira Comment
                  </button>
                </Tooltip>

                {receipt && state && (
                  <Tooltip content="Copy a clean Markdown table ready to paste into your pull request." align="end">
                    <button
                      type="button"
                      className="sm-btn sm-btn-compact"
                      onClick={() =>
                        void copyText(
                          'pr-receipt',
                          'PR Receipt Markdown',
                          buildPrReceiptMarkdown(issueKey, state, receipt)
                        )
                      }
                    >
                      {copiedKey === 'pr-receipt' ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === 'pr-receipt' ? 'Copied' : 'Copy PR Receipt Markdown'}
                    </button>
                  </Tooltip>
                )}

                <span className={verdictPillClass(receipt?.verdict)}>
                  {receipt
                    ? `${getPlainVerdictLabel(receipt.verdict)} (${receipt.coverage_score}%)`
                    : 'Not Audited Yet'}
                </span>
              </div>
            </div>

            {receipt ? (
              <>
                <p className="sm-subtitle sm-m0-mb8">{receipt.summary}</p>
                <div className="sm-table-wrap">
                  <table className="sm-table">
                    <thead>
                      <tr>
                        <th>AC</th>
                        <th>Requirement</th>
                        <th>Status</th>
                        <th>Conf.</th>
                        <th>Evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.ac_matrix.map((row) => (
                        <tr key={row.ac_id}>
                          <td>
                            <strong>{row.ac_id}</strong>
                          </td>
                          <td>{row.requirement}</td>
                          <td>
                            <span
                              className={
                                row.status === 'VERIFIED'
                                  ? 'sm-pill sm-pill-pass'
                                  : row.status === 'FAILED'
                                    ? 'sm-pill sm-pill-blocked'
                                    : 'sm-pill sm-pill-drift'
                              }
                            >
                              {row.status}
                            </span>
                          </td>
                          <td>{Math.round(row.confidence * 100)}%</td>
                          <td>{row.evidence_refs.join(', ') || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div>
                <p className="sm-subtitle sm-m0-mb8">
                  No verification proofs submitted yet. Tracked Jira Acceptance Criteria (
                  {state?.acceptance_criteria.length ?? 0}):
                </p>
                {(state?.acceptance_criteria.length ?? 0) > 0 ? (
                  <ul className="sm-list">
                    {state!.acceptance_criteria.map((ac) => (
                      <li key={ac.id} className="sm-list-item">
                        <strong>{ac.id}:</strong> {ac.text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="sm-empty-state">
                    <ClipboardCheck size={14} />
                    <span>
                      Add bulleted Acceptance Criteria in the Jira description or click{' '}
                      <strong>+ Evidence</strong> above to attach proof.
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="sm-card sm-card-white">
            <div className="sm-card-title">
              <span className="sm-section-title">Linked Tickets Map</span>
              <span className="sm-meta-text">{state?.neighbors.length ?? 0} linked item(s)</span>
            </div>
            <BlastRadiusSvg
              centerKey={issueKey}
              centerLabel={state?.issue_summary ?? issueKey}
              verdict={receipt?.verdict}
              neighbors={state?.neighbors ?? []}
              collisions={collisions}
            />
          </div>
        </div>

        {/* Right Column: Dead-Ends, Shared Decisions, Reopen Autopsy */}
        <div className="sm-col-stack">
          <div className="sm-card">
            <div className="sm-card-title">
              <span className="sm-section-title" data-testid="clarity-dead-ends-heading">
                <Ban size={14} /> Known Dead-Ends to Avoid
              </span>
              <span className="sm-pill sm-pill-blocked">{deadEnds.length} Saved</span>
            </div>
            {deadEnds.length === 0 ? (
              <div className="sm-empty-state">
                <span>
                  No dead-ends flagged yet. Click <strong>+ Dead-End</strong> above so no agent
                  repeats a broken path.
                </span>
              </div>
            ) : (
              <ul className="sm-list">
                {deadEnds.map((d) => (
                  <li key={d.id} className="sm-list-item sm-dead-end">
                    <strong>
                      {d.symbol} ({d.scope})
                    </strong>
                    <div>{d.failure_reason ?? d.statement}</div>
                    <div className="sm-meta-text" style={{ marginTop: 3 }}>
                      Recorded by {d.passport.client}/{d.passport.model} · Attempts avoided:{' '}
                      {d.failure_count ?? 1}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sm-card">
            <div className="sm-card-title">
              <span className="sm-section-title">
                <BookmarkCheck size={14} /> Shared Decisions &amp; Contracts
              </span>
              <span className="sm-pill sm-pill-brand">{activeDecisions.length} Active</span>
            </div>
            {activeDecisions.length === 0 ? (
              <div className="sm-empty-state">
                <span>
                  No decisions pinned yet. Click <strong>+ Decision</strong> above to set rules
                  every agent follows.
                </span>
              </div>
            ) : (
              <ul className="sm-list">
                {activeDecisions.map((d) => (
                  <li key={d.id} className="sm-list-item sm-decision-item">
                    <div className="sm-title-group">
                      <strong>
                        {d.symbol} ({d.scope})
                      </strong>
                      <span className="sm-pill sm-pill-neutral">{d.kind}</span>
                    </div>
                    <div style={{ marginTop: 3 }}>{d.statement}</div>
                    <div className="sm-meta-text" style={{ marginTop: 3 }}>
                      Recorded by {d.passport.client}/{d.passport.model}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sm-card">
            <div className="sm-card-title">
              <span className="sm-section-title">
                <History size={14} /> Reopen Root-Cause Review
              </span>
              <div className="sm-actions">
                <Tooltip content="Run a non-mutating 3-lane root-cause preview across spec drift, handoffs, and proof gaps." align="end">
                  <button
                    className="sm-btn sm-btn-compact"
                    disabled={busy}
                    onClick={() => void handleRunAutopsy(false)}
                  >
                    Preview Autopsy
                  </button>
                </Tooltip>
                {canEdit && state?.issue_status.toLowerCase().includes('reopen') && (
                  <button
                    className="sm-btn sm-btn-primary sm-btn-compact"
                    disabled={busy}
                    onClick={() => void handleRunAutopsy(true)}
                  >
                    Save Autopsy
                  </button>
                )}
              </div>
            </div>
            {displayedAutopsy ? (
              <div>
                <p className="sm-m0-mb8">
                  <strong>
                    {displayedAutopsy.from_status} → {displayedAutopsy.to_status}:
                  </strong>{' '}
                  {displayedAutopsy.primary_cause}
                </p>
                <ul className="sm-list">
                  {displayedAutopsy.lanes.map((lane) => (
                    <li key={lane.lane} className="sm-list-item">
                      <div className="sm-title-group">
                        <strong>{lane.lane}</strong>
                        <span
                          className={
                            lane.severity === 'HIGH'
                              ? 'sm-pill sm-pill-blocked'
                              : lane.severity === 'MEDIUM'
                                ? 'sm-pill sm-pill-drift'
                                : 'sm-pill sm-pill-pass'
                          }
                        >
                          {lane.severity}
                        </span>
                      </div>
                      <div className="sm-subtitle">{lane.findings.join(' ')}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="sm-empty-state">
                <span>
                  Runs automatically on Done → Reopened, or click <strong>Preview Autopsy</strong>.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Zone 7 — Collapsed-by-default Engine Details Disclosure */}
      <details className="sm-card sm-card-white sm-details" data-testid="engine-details">
        <summary>
          <span className="sm-title-group">
            <SlidersHorizontal size={13} />
            <span>Engine Details · Vector Clock, Token Compression &amp; Raw Kernel Payload</span>
          </span>
          <ChevronDown size={14} />
        </summary>
        <div className="sm-card-title">
          <div className="sm-actions">
            <select
              className="sm-select"
              aria-label="Lens Format"
              value={format}
              onChange={(e) => setFormat(e.target.value as LensFormat)}
            >
              <option value="json">Format: JSON</option>
              <option value="toon">Format: TOON</option>
            </select>
            <button
              className="sm-btn sm-btn-compact"
              onClick={() => void copyText('lens-payload', 'Agent Handoff Payload', lensText)}
            >
              {copiedKey === 'lens-payload' ? <Check size={13} /> : <Copy size={13} />}
              {copiedKey === 'lens-payload' ? 'Copied' : 'Copy Payload'}
            </button>
          </div>
          <span className="sm-meta-text">
            Vector Clock: (J:{state?.clock.J ?? 0}, C:{state?.clock.C ?? 0}, A:
            {state?.clock.A ?? 0}) · Budget: {lens?.estimated_tokens ?? 0}/
            {lens?.token_budget ?? 0} tok ({lens?.savings_pct ?? 0}% saved
            {lens?.toon_savings_pct !== undefined ? `, TOON -${lens.toon_savings_pct}%` : ''}) ·
            Jaccard ≥ 0.72 · Graph:{' '}
            {data?.twg_status.used ? 'Teamwork Graph' : 'Jira Links Fallback'} · KVS:{' '}
            <code>sm:issue:{issueKey}</code> · Secrets scrubbed:{' '}
            {state?.redaction_stats.total_redactions ?? 0}
          </span>
        </div>
        {state?.lease && (
          <p className="sm-meta-text">
            Lock Clock: (J:{state.lease.clock_at_acquire.J}, C:{state.lease.clock_at_acquire.C}, A:
            {state.lease.clock_at_acquire.A}) · Session: {state.lease.holder.session_id}
          </p>
        )}
        {data?.twg_status.fallback_reason && (
          <p className="sm-meta-text">Graph note: {data.twg_status.fallback_reason}</p>
        )}
        <pre className="sm-code">{lensText}</pre>
      </details>
    </div>
  );
};
