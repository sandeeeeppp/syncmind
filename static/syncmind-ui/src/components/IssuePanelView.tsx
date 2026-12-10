import React, { useEffect, useState } from 'react';
import { invoke, rovo } from '@forge/bridge';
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
  return `Expires in ${mins}m ${secs}s`;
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

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardFallback(null);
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
        res.redaction_count > 0
          ? ` (${res.redaction_count} secret(s) redacted)`
          : '';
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
      <div className="sm-header">
        <div>
          <div className="sm-title-group">
            <h2 className="sm-title">SyncMind · {issueKey}</h2>
            <span className={verdictPillClass(receipt?.verdict)}>
              {getPlainVerdictLabel(receipt?.verdict)}
            </span>
            {!canEdit && <span className="sm-pill sm-pill-neutral">Read-Only View</span>}
          </div>
          <p className="sm-subtitle">
            {state?.issue_summary ||
              'Shared Dead-End Memory · Live Spec-Change Guard · Verified Requirement Proofs'}
          </p>
        </div>

        <div className="sm-actions">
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

          <button
            className="sm-btn sm-btn-primary"
            disabled={busy || !canEdit}
            onClick={handleShadowAudit}
          >
            Run Shadow Audit
          </button>
          <button
            className="sm-btn"
            disabled={busy || loading}
            onClick={() => void loadPanel(role, format)}
          >
            Refresh
          </button>
        </div>
      </div>

      {/* 5-Second Plain-English Status Banner */}
      <div
        data-testid="clarity-status-banner"
        className={`sm-banner ${
          clarityBanner.tone === 'blocked'
            ? 'sm-banner-error'
            : clarityBanner.tone === 'drift'
              ? 'sm-banner-drift'
              : clarityBanner.tone === 'pass'
                ? 'sm-banner-pass'
                : 'sm-banner-info'
        }`}
      >
        <strong>{clarityBanner.headline}</strong>
        {clarityBanner.detail && <div className="sm-subtitle">{clarityBanner.detail}</div>}
      </div>

      {error && <div className="sm-banner sm-banner-error">{error}</div>}
      {notice && <div className="sm-banner sm-banner-info">{notice}</div>}
      {clipboardFallback && (
        <div className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title">
            <span>{clipboardFallback.label} (Select &amp; Copy)</span>
            <button className="sm-btn" onClick={() => setClipboardFallback(null)}>
              Dismiss
            </button>
          </div>
          <pre className="sm-code">{clipboardFallback.text}</pre>
        </div>
      )}

      {/* Moment 1 Inline Composer Bar */}
      <div data-testid="inline-composer" className="sm-card sm-card-white sm-mb-12">
        <div className="sm-card-title">
          <span>Add to Shared Ticket Memory</span>
          <div className="sm-actions">
            <button
              type="button"
              data-testid="composer-btn-dead-end"
              className={`sm-btn ${composerMode === 'dead-end' ? 'sm-btn-danger' : ''}`}
              disabled={!canEdit || busy}
              title={
                canEdit
                  ? 'Save a failed approach so future agents never repeat it'
                  : 'EDIT_ISSUES permission required'
              }
              onClick={() => openComposerMode('dead-end')}
            >
              + Dead-End
            </button>
            <button
              type="button"
              data-testid="composer-btn-decision"
              className={`sm-btn ${composerMode === 'decision' ? 'sm-btn-primary' : ''}`}
              disabled={!canEdit || busy}
              title={
                canEdit
                  ? 'Record a technical decision or contract rule'
                  : 'EDIT_ISSUES permission required'
              }
              onClick={() => openComposerMode('decision')}
            >
              + Decision
            </button>
            <button
              type="button"
              data-testid="composer-btn-evidence"
              className={`sm-btn ${composerMode === 'evidence' ? 'sm-btn-primary' : ''}`}
              disabled={!canEdit || busy}
              title={
                canEdit
                  ? 'Attach verification proof to an Acceptance Criterion'
                  : 'EDIT_ISSUES permission required'
              }
              onClick={() => openComposerMode('evidence')}
            >
              + Evidence
            </button>
          </div>
        </div>

        {!canEdit && (
          <p className="sm-subtitle">
            Read-only access — Jira <strong>Edit Issues</strong> permission is required to record
            dead-ends, decisions, or verification evidence.
          </p>
        )}

        {activeUnexpiredLease && composerMode && (
          <div className="sm-banner sm-banner-info">
            Advisory: <strong>{activeUnexpiredLease.holder.client}/{activeUnexpiredLease.holder.model}</strong>{' '}
            currently holds an active lock on this ticket. Your note will be saved safely alongside
            their session.
          </div>
        )}

        {liveRedaction.count > 0 && (
          <div data-testid="redaction-preview-badge" className="sm-banner sm-banner-drift">
            <strong>Secret Guard Active:</strong> {liveRedaction.badgeText}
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
                Save Dead-End Guardrail
              </button>
              <button
                type="button"
                className="sm-btn"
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
                Save Decision
              </button>
              <button
                type="button"
                className="sm-btn"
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
                Record Verification Proof
              </button>
              <button
                type="button"
                className="sm-btn"
                onClick={() => setComposerMode(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Polarity Conflict Resolution Card */}
      {activeConflicts.length > 0 && (
        <div
          data-testid="polarity-conflict-card"
          className="sm-card sm-banner-drift sm-mb-12"
        >
          <div className="sm-card-title">
            <span>Contradictory Directives Detected ({activeConflicts.length})</span>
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
                <div className="sm-grid-2">
                  <div className="sm-list-item">
                    <strong>Existing:</strong> {pair.existingAtom.statement}
                  </div>
                  <div className="sm-list-item">
                    <strong>New:</strong> {pair.newAtom.statement}
                  </div>
                </div>
                <div className="sm-actions">
                  <button
                    type="button"
                    data-testid="conflict-resolve-keep-new"
                    className="sm-btn sm-btn-primary"
                    disabled={busy || !canEdit}
                    onClick={() =>
                      void handleResolveConflict('KEEP_NEW', pair.newAtom.id, pair.existingAtom.id)
                    }
                  >
                    Keep New
                  </button>
                  <button
                    type="button"
                    data-testid="conflict-resolve-keep-existing"
                    className="sm-btn"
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
                  <button
                    type="button"
                    data-testid="conflict-resolve-invalidate"
                    className="sm-btn sm-btn-danger"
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
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(leaseStale || unresolvedDrifts.length > 0) && (
        <div className="sm-banner sm-banner-drift">
          <strong>Live Spec-Change Guard:</strong>{' '}
          {leaseStale
            ? 'The active coding session started before the latest Jira or Confluence spec edit. '
            : ''}
          {unresolvedDrifts.length > 0
            ? `${unresolvedDrifts.length} open spec alert(s): ${unresolvedDrifts[unresolvedDrifts.length - 1].reason}`
            : ''}
        </div>
      )}

      {collisions.length > 0 && (
        <div className="sm-card sm-banner-error sm-mb-12">
          <div className="sm-card-title">
            <span>Sibling Ticket Conflicts ({collisions.length})</span>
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

      <div className="sm-grid-2">
        {/* Acceptance Criteria Progress Summary */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span data-testid="clarity-checklist-heading">Acceptance Criteria Verification</span>
            <span className="sm-pill sm-pill-brand">
              {receipt?.coverage_score ?? 0}% Verified · {deadEnds.length} Dead-End
              {deadEnds.length === 1 ? '' : 's'}
            </span>
          </div>
          <progress
            data-testid="ac-progress-bar"
            className={`sm-progress ${progressClass}`}
            max={100}
            value={receipt?.coverage_score ?? 0}
            aria-label="Acceptance Criteria Coverage"
          />
          <p className="sm-subtitle">
            {state?.acceptance_criteria.length ?? 0} requirement(s) tracked ·{' '}
            {state?.checkpoints.length ?? 0} handoff step(s) · {unresolvedDrifts.length} open spec
            alert(s)
          </p>
        </div>

        {/* Who Is Working on This Ticket */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span data-testid="clarity-lock-heading">Who Is Working on This Ticket</span>
            {state?.lease && canEdit && (
              <button
                className="sm-btn sm-btn-danger"
                disabled={busy}
                onClick={handleReleaseLease}
              >
                Release Lock
              </button>
            )}
          </div>
          {state?.lease ? (
            <div>
              <strong>
                {state.lease.holder.client} / {state.lease.holder.model}
              </strong>
              <p className="sm-subtitle">
                Task: {state.lease.intent} · {formatRemainingLease(state.lease.expires_at, nowMs)}
              </p>
              <p className="sm-subtitle">
                {leaseStale
                  ? 'Started before the latest spec update — refresh before merging.'
                  : 'Working against the latest Jira & Confluence specs.'}
              </p>
            </div>
          ) : (
            <p className="sm-subtitle">
              Unlocked — any coding agent or teammate can claim this ticket.
            </p>
          )}
        </div>
      </div>

      {/* Visual Handoff Timeline Strip */}
      <div className="sm-card sm-card-white sm-mb-12">
        <div className="sm-card-title">
          <span>Agent Handoff Timeline</span>
          <span>{timelineNodes.length} step(s)</span>
        </div>
        <div data-testid="handoff-timeline-strip" className="sm-timeline-strip">
          {timelineNodes.length === 0 ? (
            <p className="sm-subtitle">
              No agent checkpoints or active locks yet. Handoffs between Cursor, Claude Code,
              Antigravity, and teammates will appear chronologically here as work progresses.
            </p>
          ) : (
            timelineNodes.map((node, idx) => (
              <React.Fragment key={node.id}>
                <div
                  className={`sm-timeline-node ${node.isActiveLock ? 'sm-timeline-node-active' : ''}`}
                >
                  <div className="sm-title-group">
                    <strong>{node.actorLabel}</strong>
                    <span
                      className={
                        node.isActiveLock ? 'sm-pill sm-pill-pass' : 'sm-pill sm-pill-brand'
                      }
                    >
                      {node.stepBadge}
                    </span>
                  </div>
                  <div className="sm-timeline-summary">{node.summary}</div>
                  {node.nextStep && (
                    <div className="sm-subtitle">Next: {node.nextStep}</div>
                  )}
                </div>
                {idx < timelineNodes.length - 1 && (
                  <div className="sm-timeline-arrow" aria-hidden="true">
                    →
                  </div>
                )}
              </React.Fragment>
            ))
          )}
        </div>
      </div>

      {/* Confidence Receipt */}
      <div className="sm-card sm-card-white sm-mb-12">
        <div className="sm-card-title">
          <span>Shadow Audit Receipt</span>
          <div className="sm-actions">
            <button
              type="button"
              data-testid="post-jira-comment-btn"
              className="sm-btn sm-btn-primary"
              disabled={busy || !canComment}
              title={
                canComment
                  ? 'Post a redacted Confidence Receipt to Jira comments'
                  : 'ADD_COMMENTS permission required'
              }
              onClick={() => void handlePostReceiptComment()}
            >
              Post Receipt to Jira Comment
            </button>
            {receipt && state && (
              <button
                type="button"
                className="sm-btn"
                onClick={() =>
                  void copyText('PR Receipt Markdown', buildPrReceiptMarkdown(issueKey, state, receipt))
                }
              >
                Copy PR Receipt Markdown
              </button>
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
            <p className="sm-m0-mb8">{receipt.summary}</p>
            <div className="sm-table-wrap">
              <table className="sm-table">
                <thead>
                  <tr>
                    <th>AC</th>
                    <th>Requirement</th>
                    <th>Status</th>
                    <th>Confidence</th>
                    <th>Evidence Refs</th>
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
              <p className="sm-subtitle">
                Add bulleted Acceptance Criteria in the Jira description or click{' '}
                <strong>+ Evidence</strong> above to attach proof.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="sm-grid-2">
        {/* Known Dead-Ends to Avoid */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span data-testid="clarity-dead-ends-heading">Known Dead-Ends to Avoid</span>
            <span className="sm-pill sm-pill-blocked">{deadEnds.length} Saved</span>
          </div>
          {deadEnds.length === 0 ? (
            <p className="sm-subtitle">
              No dead-ends flagged yet. Click <strong>+ Dead-End</strong> above or let your IDE
              agent record failed paths so nobody repeats them.
            </p>
          ) : (
            <ul className="sm-list">
              {deadEnds.map((d) => (
                <li key={d.id} className="sm-list-item sm-dead-end">
                  <strong>
                    {d.symbol} ({d.scope})
                  </strong>
                  <div>{d.failure_reason ?? d.statement}</div>
                  <div className="sm-subtitle">
                    Recorded by: {d.passport.client}/{d.passport.model} · Attempts avoided:{' '}
                    {d.failure_count ?? 1}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Active Decisions & Contracts */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span>Shared Decisions &amp; Contracts</span>
            <span className="sm-pill sm-pill-brand">{activeDecisions.length} Active</span>
          </div>
          {activeDecisions.length === 0 ? (
            <p className="sm-subtitle">
              No shared architectural decisions recorded yet. Click <strong>+ Decision</strong>{' '}
              above to pin key rules for every coding agent.
            </p>
          ) : (
            <ul className="sm-list">
              {activeDecisions.map((d) => (
                <li key={d.id} className="sm-list-item">
                  <div className="sm-title-group">
                    <strong>
                      {d.symbol} ({d.scope})
                    </strong>
                    <span className="sm-pill sm-pill-neutral">{d.kind}</span>
                  </div>
                  <div>{d.statement}</div>
                  <div className="sm-subtitle">
                    Recorded by: {d.passport.client}/{d.passport.model}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Reopen Root-Cause Review & Linked Tickets Map */}
      <div className="sm-grid-2">
        <div className="sm-card">
          <div className="sm-card-title">
            <span>Reopen Root-Cause Review</span>
            <div className="sm-actions">
              <button
                className="sm-btn"
                disabled={busy}
                onClick={() => void handleRunAutopsy(false)}
              >
                Preview Autopsy
              </button>
              {canEdit && state?.issue_status.toLowerCase().includes('reopen') && (
                <button
                  className="sm-btn sm-btn-primary"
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
            <p className="sm-subtitle">
              No reopen events yet. Automatically runs on Done → Reopened, or click &quot;Preview
              Autopsy&quot;.
            </p>
          )}
        </div>

        <div className="sm-card sm-card-white">
          <div className="sm-card-title">
            <span>Linked Tickets Map</span>
            <span>{state?.neighbors.length ?? 0} linked item(s)</span>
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

      {/* Collapsed-by-default Engine Details Disclosure */}
      <details className="sm-card sm-card-white sm-details" data-testid="engine-details">
        <summary>
          Engine Details · Vector Clock, Token Compression &amp; Raw Kernel Payload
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
              className="sm-btn"
              onClick={() => void copyText('Agent Handoff Payload', lensText)}
            >
              Copy Payload
            </button>
          </div>
          <span className="sm-subtitle">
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
          <p className="sm-subtitle">
            Lock Clock: (J:{state.lease.clock_at_acquire.J}, C:{state.lease.clock_at_acquire.C}, A:
            {state.lease.clock_at_acquire.A}) · Session: {state.lease.holder.session_id}
          </p>
        )}
        {data?.twg_status.fallback_reason && (
          <p className="sm-subtitle">Graph note: {data.twg_status.fallback_reason}</p>
        )}
        <pre className="sm-code">{lensText}</pre>
      </details>
    </div>
  );
};
