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
import { BlastRadiusSvg } from './BlastRadiusSvg';

interface IssuePanelResponse {
  issue_key: string;
  state: IssueMemoryState;
  lens: CompiledLens;
  collisions?: NeighborCollision[];
  twg_status: { used: boolean; fallback_reason?: string };
  confluence_status?: { installed: boolean; degraded: boolean; page_id: string; version?: number; title?: string } | null;
  can_edit?: boolean;
}

interface IssuePanelViewProps {
  issueKey: string;
}

function verdictPillClass(verdict?: string | null): string {
  if (verdict === 'PASS') return 'sm-pill sm-pill-pass';
  if (verdict === 'DRIFT') return 'sm-pill sm-pill-drift';
  if (verdict === 'BLOCKED') return 'sm-pill sm-pill-blocked';
  return 'sm-pill sm-pill-neutral';
}

function formatRemainingLease(expiresAt: string, nowMs: number): string {
  const diffSec = Math.floor((Date.parse(expiresAt) - nowMs) / 1000);
  if (Number.isNaN(diffSec)) return expiresAt;
  if (diffSec <= 0) return 'Expired (preemptable)';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `Expires in ${mins}m ${secs}s`;
}

function buildPrReceiptMarkdown(issueKey: string, state: IssueMemoryState, receipt: ConfidenceReceipt): string {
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
    lines.push('', `> **DO_NOT_RETRY Guardrails (${deadEnds.length}):** ` + deadEnds.map((d) => `${d.symbol}: ${d.failure_reason ?? d.statement}`).join(' | '));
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
  const [clipboardFallback, setClipboardFallback] = useState<{ label: string; text: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [previewAutopsy, setPreviewAutopsy] = useState<IssueMemoryState['reopen_autopsies'][number] | null>(null);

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
      setNotice('Cooperative lease released.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to release lease.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAutopsy = async (persist: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await invoke<{ autopsy: IssueMemoryState['reopen_autopsies'][number]; preview?: boolean }>(
        'triggerReopenAutopsy',
        {
          issueKey,
          fromStatus: 'Done',
          toStatus: data?.state.issue_status ?? 'Reopened',
          preview: !persist
        }
      );
      setPreviewAutopsy(res.autopsy);
      if (persist) {
        await loadPanel(role, format);
        setNotice('3-Lane Reopen Autopsy persisted to KVS.');
      } else {
        setNotice('3-Lane Autopsy preview computed (non-mutating dry run).');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autopsy failed.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return <div className="sm-shell">Loading SyncMind Issue Kernel for {issueKey}...</div>;
  }

  const state = data?.state;
  const lens = data?.lens;
  const collisions = data?.collisions ?? [];
  const receipt = state?.last_receipt;
  const canEdit = data?.can_edit !== false;
  const deadEnds = (state?.atoms ?? []).filter((a) => a.status === 'DO_NOT_RETRY');
  const unresolvedDrifts = (state?.drift_flags ?? []).filter((d) => !d.resolved);
  const leaseStale =
    Boolean(state?.lease) &&
    ((state!.lease!.clock_at_acquire.J < state!.clock.J) ||
      (state!.lease!.clock_at_acquire.C < state!.clock.C));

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
              {receipt?.verdict ?? 'UNAUDITED'}
            </span>
            {state && (
              <span className="sm-pill sm-pill-brand" title="Tracks Jira, Confluence & Agent epochs">
                Drift Clock ({state.clock.J}, {state.clock.C}, {state.clock.A})
              </span>
            )}
            {!canEdit && <span className="sm-pill sm-pill-neutral">Read-Only View</span>}
          </div>
          <p className="sm-subtitle">
            {state?.issue_summary || 'Shared Dead-End Memory · Mid-Flight Drift Guard · Shadow Audit Receipt'}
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
            <option value="pm_drift">View: Drift Check</option>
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

      {(leaseStale || unresolvedDrifts.length > 0) && (
        <div className="sm-banner sm-banner-drift">
          <strong>Mid-Flight Drift Guard:</strong>{' '}
          {leaseStale
            ? `Active lock started at (J:${state!.lease!.clock_at_acquire.J}, C:${state!.lease!.clock_at_acquire.C}), behind current Jira/Spec state (J:${state!.clock.J}, C:${state!.clock.C}). `
            : ''}
          {unresolvedDrifts.length > 0
            ? `${unresolvedDrifts.length} unresolved spec change(s): ${unresolvedDrifts[unresolvedDrifts.length - 1].reason}`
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
                    Local: "{col.local_statement}" vs Neighbor: "{col.neighbor_statement}"
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sm-grid-2">
        {/* Shared Dead-End Memory Summary & Active Lock */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span>Shadow Audit &amp; Context Summary</span>
            <span className="sm-pill sm-pill-brand">
              {deadEnds.length} Do Not Retry · {receipt?.coverage_score ?? 0}% AC Verified
            </span>
          </div>
          <progress
            className={`sm-progress ${progressClass}`}
            max={100}
            value={receipt?.coverage_score ?? 0}
            aria-label="Acceptance Criteria Coverage"
          />
          <p className="sm-subtitle">
            {state?.acceptance_criteria.length ?? 0} Acceptance Criteria tracked ·{' '}
            {state?.checkpoints.length ?? 0} agent checkpoints ·{' '}
            {unresolvedDrifts.length} drift alert(s)
          </p>
        </div>

        <div className="sm-card">
          <div className="sm-card-title">
            <span>Active Agent Lock</span>
            {state?.lease && canEdit && (
              <button className="sm-btn sm-btn-danger" disabled={busy} onClick={handleReleaseLease}>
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
                Session: {state.lease.holder.session_id} · Task: {state.lease.intent}
              </p>
              <p className="sm-subtitle">
                {formatRemainingLease(state.lease.expires_at, nowMs)} · Locked at (J:
                {state.lease.clock_at_acquire.J}, C:{state.lease.clock_at_acquire.C}, A:
                {state.lease.clock_at_acquire.A})
              </p>
            </div>
          ) : (
            <p className="sm-subtitle">Unlocked — any IDE agent or reviewer can claim this ticket.</p>
          )}
        </div>
      </div>

      {/* Confidence Receipt */}
      <div className="sm-card sm-card-white sm-mb-12">
        <div className="sm-card-title">
          <span>Shadow Audit Receipt (AC Proof)</span>
          <div className="sm-actions">
            {receipt && state && (
              <button
                className="sm-btn"
                onClick={() => void copyText('PR Receipt Markdown', buildPrReceiptMarkdown(issueKey, state, receipt))}
              >
                Copy PR Receipt Markdown
              </button>
            )}
            <span className={verdictPillClass(receipt?.verdict)}>
              {receipt ? `${receipt.verdict} (${receipt.coverage_score}%)` : 'NO RECEIPT YET'}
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
              No evidence submitted yet. Extracted Jira Acceptance Criteria ({state?.acceptance_criteria.length ?? 0}):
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
                Add bulleted Acceptance Criteria in the Jira description or submit evidence via MCP (`syncmind-submit-evidence`).
              </p>
            )}
          </div>
        )}
      </div>

      {/* Checkpoints & Drift Flags (visible pre-evidence too) */}
      {state && (state.checkpoints.length > 0 || state.drift_flags.length > 0) && (
        <div className="sm-grid-2">
          <div className="sm-card">
            <div className="sm-card-title">
              <span>Recent Agent Checkpoints ({state.checkpoints.length})</span>
            </div>
            {state.checkpoints.length === 0 ? (
              <p className="sm-subtitle">No checkpoints recorded yet.</p>
            ) : (
              <ul className="sm-list">
                {state.checkpoints.slice(-3).reverse().map((cp) => (
                  <li key={cp.checkpoint_id} className="sm-list-item">
                    <strong>
                      {cp.passport.client}/{cp.passport.model}
                    </strong>{' '}
                    <span className="sm-pill sm-pill-brand">A:{cp.clock.A}</span>
                    <div>{cp.summary}</div>
                    <div className="sm-subtitle">
                      Files: {cp.files_touched.join(', ') || '—'} · Next: {cp.next_step}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sm-card">
            <div className="sm-card-title">
              <span>Spec Drift Flags ({state.drift_flags.length})</span>
            </div>
            {state.drift_flags.length === 0 ? (
              <p className="sm-subtitle">No specification drift flags recorded.</p>
            ) : (
              <ul className="sm-list">
                {state.drift_flags.slice(-4).reverse().map((df) => (
                  <li key={df.id} className="sm-list-item">
                    <span className={df.resolved ? 'sm-pill sm-pill-pass' : 'sm-pill sm-pill-drift'}>
                      {df.resolved ? 'RESOLVED' : df.severity}
                    </span>{' '}
                    {df.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="sm-grid-2">
        {/* Shared Dead-End Memory (DO_NOT_RETRY) */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span>Shared Dead-End Memory</span>
            <span className="sm-pill sm-pill-blocked">{deadEnds.length} Do Not Retry</span>
          </div>
          {deadEnds.length === 0 ? (
            <p className="sm-subtitle">No failed attempts flagged yet. Agents automatically inherit Do-Not-Retry guardrails here.</p>
          ) : (
            <ul className="sm-list">
              {deadEnds.map((d) => (
                <li key={d.id} className="sm-list-item sm-dead-end">
                  <strong>
                    {d.symbol} ({d.scope})
                  </strong>
                  <div>{d.failure_reason ?? d.statement}</div>
                  <div className="sm-subtitle">
                    Origin: {d.passport.client}/{d.passport.model} · Failures: {d.failure_count ?? 1}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 3-Lane Reopen Autopsy */}
        <div className="sm-card">
          <div className="sm-card-title">
            <span>Reopen Root-Cause Autopsy</span>
            <div className="sm-actions">
              <button className="sm-btn" disabled={busy} onClick={() => void handleRunAutopsy(false)}>
                Preview Autopsy
              </button>
              {canEdit && state?.issue_status.toLowerCase().includes('reopen') && (
                <button className="sm-btn sm-btn-primary" disabled={busy} onClick={() => void handleRunAutopsy(true)}>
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
              No reopen events yet. Automatically runs on Done → Reopened, or click &quot;Preview Autopsy&quot;.
            </p>
          )}
        </div>
      </div>

      {/* Linked Tickets Map + Engine Details */}
      <div className="sm-card sm-card-white sm-mb-12">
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

      <details className="sm-card sm-card-white sm-details">
        <summary>
          Engine Details · Budget: {lens?.estimated_tokens ?? 0}/{lens?.token_budget ?? 0} tok ({lens?.savings_pct ?? 0}% saved) · Graph: {data?.twg_status.used ? 'Teamwork Graph' : 'Jira Links Fallback'}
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
            Raw {lens?.raw_estimated_tokens ?? 0} → {lens?.estimated_tokens ?? 0} tok
            {lens?.toon_savings_pct !== undefined ? ` · TOON -${lens.toon_savings_pct}%` : ''} ·
            Archival: {lens?.pagination.total_archival ?? 0} · Secrets scrubbed: {state?.redaction_stats.total_redactions ?? 0}
          </span>
        </div>
        {data?.twg_status.fallback_reason && (
          <p className="sm-subtitle">Graph note: {data.twg_status.fallback_reason}</p>
        )}
        <pre className="sm-code">{lensText}</pre>
      </details>
    </div>
  );
};
