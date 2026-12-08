import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import type { ProjectDashboardData, SandboxEpochSnapshot, SandboxSimulationResult } from '../types';
import { BlastRadiusSvg } from './BlastRadiusSvg';

interface AccessibleProject {
  id?: string;
  key: string;
  name: string;
}

interface ProjectPageViewProps {
  projectKey: string;
  isGlobalPage?: boolean;
}

function heatClass(verdict: string | null, reopenCount: number, deadEnds: number): string {
  if (verdict === 'BLOCKED' || reopenCount > 0) return 'sm-heat-cell sm-heat-high';
  if (verdict === 'DRIFT' || deadEnds > 0) return 'sm-heat-cell sm-heat-med';
  return 'sm-heat-cell sm-heat-low';
}

export const ProjectPageView: React.FC<ProjectPageViewProps> = ({
  projectKey: initialProjectKey,
  isGlobalPage = false
}) => {
  const [activeProjectKey, setActiveProjectKey] = useState(initialProjectKey);
  const [spaceInput, setSpaceInput] = useState(initialProjectKey);
  const [accessibleProjects, setAccessibleProjects] = useState<AccessibleProject[]>([]);
  const [discoveryDone, setDiscoveryDone] = useState(!isGlobalPage && Boolean(initialProjectKey));
  const [tab, setTab] = useState<'sandbox' | 'health' | 'graph'>('sandbox');
  const [dashboard, setDashboard] = useState<ProjectDashboardData | null>(null);
  const [sandbox, setSandbox] = useState<SandboxSimulationResult | null>(null);
  const [activeEpoch, setActiveEpoch] = useState<number>(4);
  const [loadingDash, setLoadingDash] = useState(true);
  const [runningSandbox, setRunningSandbox] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const demoProjectKey = activeProjectKey || 'SANDBOX';

  const discoverProjects = async () => {
    setLoadingDash(true);
    setError(null);
    try {
      const res = await invoke<{ projects: AccessibleProject[] }>('getAccessibleProjects');
      const projects = res?.projects ?? [];
      setAccessibleProjects(projects);
      if (projects.length > 0) {
        const preferred =
          initialProjectKey && projects.some((p) => p.key === initialProjectKey)
            ? initialProjectKey
            : projects[0].key;
        setActiveProjectKey(preferred);
        setSpaceInput(preferred);
      } else {
        setActiveProjectKey('');
        setSpaceInput('');
        setDashboard(null);
        setLoadingDash(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to discover accessible Jira spaces.');
      setLoadingDash(false);
    } finally {
      setDiscoveryDone(true);
    }
  };

  const loadDashboard = async (key = activeProjectKey) => {
    if (!key) {
      setDashboard(null);
      setLoadingDash(false);
      return;
    }
    setLoadingDash(true);
    setError(null);
    try {
      const res = await invoke<ProjectDashboardData>('getProjectDashboardData', { projectKey: key });
      setDashboard(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project dashboard.');
    } finally {
      setLoadingDash(false);
    }
  };

  const handleRunSandbox = async () => {
    setRunningSandbox(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<SandboxSimulationResult>('runSandboxSimulation', {
        projectKey: demoProjectKey
      });
      setSandbox(res);
      setActiveEpoch(1);
      setTab('sandbox');
      setNotice('4-Step Walkthrough executed live (Risk Heatmap & Linked Tickets Map updated).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Walkthrough simulation failed.');
    } finally {
      setRunningSandbox(false);
    }
  };

  const handleSeedDemo = async () => {
    if (!activeProjectKey) return;
    setSeedingDemo(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<ProjectDashboardData>('seedDemoProject', {
        projectKey: activeProjectKey
      });
      setDashboard(res);
      setNotice(
        `Seeded demo issues (${activeProjectKey}-100, ${activeProjectKey}-101) to live Jira storage.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to seed demo issues.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleResetDemo = async () => {
    if (!activeProjectKey) return;
    setSeedingDemo(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<ProjectDashboardData>('resetDemoProject', {
        projectKey: activeProjectKey
      });
      setDashboard(res);
      setNotice(`Cleared demo issues (${activeProjectKey}-100, ${activeProjectKey}-101).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset demo issues.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setNotice(`${label} displayed below (clipboard unavailable in iframe).`);
    }
  };

  useEffect(() => {
    if (isGlobalPage || !initialProjectKey) {
      void discoverProjects();
      return;
    }
    setActiveProjectKey(initialProjectKey);
    setSpaceInput(initialProjectKey);
    setDiscoveryDone(true);
  }, [initialProjectKey, isGlobalPage]);

  useEffect(() => {
    if (!discoveryDone || !activeProjectKey) return;
    void loadDashboard(activeProjectKey);
  }, [discoveryDone, activeProjectKey]);

  const handleSwitchSpace = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = spaceInput.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (cleaned) {
      setActiveProjectKey(cleaned);
    }
  };

  const currentEpoch: SandboxEpochSnapshot | undefined = sandbox?.epochs.find(
    (e) => e.epoch === activeEpoch
  );

  const liveIssues = dashboard?.issues ?? [];
  const previewIssues = liveIssues.length === 0 && sandbox ? sandbox.preview_issues : [];
  const heatmapIssues = liveIssues.length > 0 ? liveIssues : previewIssues;
  const isSandboxPreviewMode = liveIssues.length === 0 && previewIssues.length > 0;

  const mcpEndpoint = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
  const starterPrompt = `Before editing any file for ${demoProjectKey} tickets, connect to SyncMind MCP (${mcpEndpoint}) and call:\n1. syncmind-preflight(issueKey="${demoProjectKey}-101", role="implementer", client="cursor", model="claude-3.7", sessionId="sess-1")\n2. syncmind-acquire-lease(issueKey="${demoProjectKey}-101", intent="Implement AC", ttlSeconds=900, client="cursor", model="claude-3.7", sessionId="sess-1")\n3. syncmind-checkpoint(...) after dead-ends/decisions\n4. syncmind-submit-evidence(...) + syncmind-resolve-loop(...)`;

  return (
    <div className="sm-shell">
      <div className="sm-header">
        <div>
          <div className="sm-title-group">
            <h2 className="sm-title">
              SyncMind Control Plane{activeProjectKey ? ` · Space ${activeProjectKey}` : ''}
            </h2>
            <span className="sm-pill sm-pill-brand">$0 LLM · Zero External Egress</span>
            <span className="sm-pill sm-pill-pass">Runs on Atlassian Ready</span>
          </div>
          <p className="sm-subtitle">
            Shared Dead-End Memory · Mid-Flight Drift Guard · Shadow Audit Receipts
          </p>
        </div>

        <div className="sm-actions">
          {isGlobalPage && accessibleProjects.length > 0 && (
            <select
              className="sm-select"
              aria-label="Select Jira Space"
              value={activeProjectKey}
              onChange={(e) => {
                setActiveProjectKey(e.target.value);
                setSpaceInput(e.target.value);
              }}
            >
              {accessibleProjects.map((proj) => (
                <option key={proj.key} value={proj.key}>
                  {proj.key} — {proj.name}
                </option>
              ))}
            </select>
          )}
          {isGlobalPage && (
            <form onSubmit={handleSwitchSpace} className="sm-actions">
              <input
                className="sm-input"
                aria-label="Jira Space Key"
                placeholder="Space Key"
                value={spaceInput}
                onChange={(e) => setSpaceInput(e.target.value)}
              />
              <button type="submit" className="sm-btn" disabled={loadingDash || !spaceInput.trim()}>
                Load Space
              </button>
            </form>
          )}
          <button
            className="sm-btn sm-btn-primary"
            disabled={runningSandbox}
            onClick={handleRunSandbox}
          >
            {runningSandbox ? 'Running Walkthrough...' : 'Run 4-Step Demo'}
          </button>
          <button
            className="sm-btn"
            onClick={() => setShowOnboarding((prev) => !prev)}
          >
            {showOnboarding ? 'Hide Setup Guide' : 'Connect IDE / Agent'}
          </button>
          <button
            className="sm-btn"
            disabled={loadingDash}
            onClick={() => (activeProjectKey ? void loadDashboard(activeProjectKey) : void discoverProjects())}
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="sm-banner sm-banner-error">{error}</div>}
      {notice && <div className="sm-banner sm-banner-info">{notice}</div>}
      {discoveryDone && !activeProjectKey && accessibleProjects.length === 0 && !error && (
        <div className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title">
            <span>Welcome to SyncMind Control Plane</span>
            <span className="sm-pill sm-pill-brand">Cold-Start Ready</span>
          </div>
          <p className="sm-subtitle">
            No Jira spaces found yet — Run 4-Step Demo below or create a Space.
          </p>
        </div>
      )}

      {showOnboarding && (
        <div className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title">
            <span>Connect Cursor / Claude Code / Antigravity to SyncMind MCP</span>
            <button
              className="sm-btn sm-btn-primary"
              onClick={() => void copyText('IDE MCP Starter Prompt', starterPrompt)}
            >
              Copy Starter Prompt
            </button>
          </div>
          <ol className="sm-onboarding-list">
            <li>Open <strong>admin.atlassian.com</strong> → <strong>Apps → Sites → [Your Site] → Connected apps</strong>.</li>
            <li>Locate <strong>SyncMind</strong> (<code>syncmind-mcp-server</code>) and toggle <strong>Tools ON</strong>.</li>
            <li>Connect Cursor, Claude Code, or Antigravity to SyncMind&apos;s exact Forge MCP server URL via Atlassian OAuth: <code>{mcpEndpoint}</code></li>
            <li>Paste the starter prompt below into your agent so it shares dead-ends, drift clocks, and AC proofs automatically:</li>
          </ol>
          <pre className="sm-code">{starterPrompt}</pre>
        </div>
      )}

      {/* Top KPI Cards (3 Core Value Props + Volume) */}
      <div className="sm-grid-4">
        <div className="sm-card">
          <div className="sm-card-title">Tracked Issues</div>
          <div className="sm-kpi-value">{dashboard?.stats.total_issues ?? 0}</div>
          <div className="sm-subtitle">
            {activeProjectKey ? `Space ${activeProjectKey}` : 'Sandbox Mode'}
            {isSandboxPreviewMode ? ` (+${previewIssues.length} demo)` : ''}
          </div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title">Active Agent Locks</div>
          <div className="sm-kpi-value">{dashboard?.stats.active_leases ?? 0}</div>
          <div className="sm-subtitle">Prevents parallel agent overwrites</div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title">Shared Dead-End Memory</div>
          <div className="sm-kpi-value">{dashboard?.stats.total_dead_ends ?? 0}</div>
          <div className="sm-subtitle">&quot;Do Not Retry&quot; guardrails kept</div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title">Drift &amp; Reopen Guards</div>
          <div className="sm-kpi-value">
            {(dashboard?.stats.drift_or_blocked ?? 0) + (dashboard?.stats.total_reopens ?? 0)}
          </div>
          <div className="sm-subtitle">Shadow Audits &amp; Reopen Autopsies</div>
        </div>
      </div>

      <div className="sm-tabs">
        <button
          className={`sm-tab ${tab === 'sandbox' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('sandbox')}
        >
          4-Step Interactive Demo
        </button>
        <button
          className={`sm-tab ${tab === 'health' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('health')}
        >
          Project Risk Heatmap ({heatmapIssues.length})
        </button>
        <button
          className={`sm-tab ${tab === 'graph' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('graph')}
        >
          Linked Tickets Map
        </button>
      </div>

      {tab === 'sandbox' && (
        <div>
          {!sandbox ? (
            <div className="sm-card sm-card-white">
              <div className="sm-card-title">30-Second Cross-Agent Walkthrough</div>
              <p>
                Click <strong>Run 4-Step Demo</strong> above to watch two coding agents + Rovo Shadow
                Reviewer work through a real feature handoff without setup:
              </p>
              <ol>
                <li>
                  <strong>Step 1 — Shared Dead-End Memory &amp; Redaction:</strong> Cursor hits a failing
                  Redis path (saved permanently as <code>DO_NOT_RETRY</code>) while an accidental{' '}
                  <code>ATATT3x...</code> secret is scrubbed before storage.
                </li>
                <li>
                  <strong>Step 2 — Conflict Guard &amp; Handoff:</strong> Claude Code is blocked from
                  overwriting Cursor&apos;s active lock, then receives the &quot;Do Not Retry&quot; handoff and
                  spots a contract conflict on sibling ticket <code>{demoProjectKey}-100</code>.
                </li>
                <li>
                  <strong>Step 3 — Mid-Flight Drift Guard &amp; Shadow Audit:</strong> PM adds AC-3 &amp;
                  updates the Confluence ADR mid-coding → Drift Guard flags stale assumptions →
                  updated tests achieve a <code>PASS</code> (100%) Shadow Audit Receipt.
                </li>
                <li>
                  <strong>Step 4 — Reopen Root-Cause Autopsy:</strong> When the ticket reopens,
                  SyncMind attributes root causes across Spec Drift, Agent Handoff, and Evidence Gaps.
                </li>
              </ol>
              <div className="sm-actions">
                <button
                  className="sm-btn sm-btn-primary"
                  disabled={runningSandbox}
                  onClick={handleRunSandbox}
                >
                  Run 4-Step Demo Now
                </button>
                <button
                  className="sm-btn"
                  disabled={seedingDemo || !activeProjectKey}
                  onClick={handleSeedDemo}
                >
                  {seedingDemo ? 'Seeding...' : 'Seed Sample Tickets'}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="sm-epoch-bar">
                {sandbox.epochs.map((ep) => (
                  <button
                    key={ep.epoch}
                    className={`sm-epoch-btn ${
                      activeEpoch === ep.epoch ? 'sm-epoch-btn-active' : ''
                    }`}
                    onClick={() => setActiveEpoch(ep.epoch)}
                  >
                    <div>
                      <strong>Step {ep.epoch}</strong> ·{' '}
                      <span className="sm-pill sm-pill-brand">
                        Clock ({ep.clock.J},{ep.clock.C},{ep.clock.A})
                      </span>
                    </div>
                    <div className="sm-subtitle">{ep.title.replace(/^Epoch \d+ — /, '')}</div>
                  </button>
                ))}
              </div>

              {currentEpoch && (
                <div className="sm-card sm-card-white">
                  <div className="sm-header">
                    <div>
                      <h3 className="sm-title">{currentEpoch.title.replace(/^Epoch /, 'Step ')}</h3>
                      <p className="sm-subtitle">{currentEpoch.subtitle}</p>
                    </div>
                    <div className="sm-actions">
                      <span className="sm-pill sm-pill-blocked">
                        Do Not Retry: {currentEpoch.dead_end_count}
                      </span>
                      <span className="sm-pill sm-pill-purple">
                        Secrets Scrubbed: {currentEpoch.redaction_count}
                      </span>
                      <span
                        className={`sm-pill ${
                          currentEpoch.verdict === 'PASS'
                            ? 'sm-pill-pass'
                            : currentEpoch.verdict === 'DRIFT'
                              ? 'sm-pill-drift'
                              : 'sm-pill-neutral'
                        }`}
                      >
                        {currentEpoch.verdict} ({currentEpoch.coverage_score}%)
                      </span>
                      {activeEpoch > 1 && (
                        <button
                          className="sm-btn"
                          onClick={() => setActiveEpoch(activeEpoch - 1)}
                        >
                          ← Prev Step
                        </button>
                      )}
                      {activeEpoch < 4 && (
                        <button
                          className="sm-btn sm-btn-primary"
                          onClick={() => setActiveEpoch(activeEpoch + 1)}
                        >
                          Next Step →
                        </button>
                      )}
                    </div>
                  </div>

                  {currentEpoch.collisions.length > 0 && (
                    <div className="sm-banner sm-banner-error">
                      <strong>Sibling Collision Detected:</strong>{' '}
                      {currentEpoch.collisions.map((c) => c.summary).join(' | ')}
                    </div>
                  )}

                  <div className="sm-grid-2">
                    <div className="sm-card">
                      <div className="sm-card-title">What Happened</div>
                      <ul className="sm-list">
                        {currentEpoch.events.map((ev, i) => (
                          <li key={i} className="sm-list-item">
                            {ev}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="sm-card">
                      <div className="sm-card-title">Linked Tickets Map</div>
                      <BlastRadiusSvg
                        centerKey={currentEpoch.state.issue_key}
                        centerLabel={currentEpoch.state.issue_summary}
                        verdict={currentEpoch.verdict}
                        neighbors={currentEpoch.state.neighbors}
                        collisions={currentEpoch.collisions}
                      />
                    </div>
                  </div>

                  {currentEpoch.receipt && (
                    <div className="sm-card sm-mb-12">
                      <div className="sm-card-title">
                        <span>Shadow Audit Receipt (AC Verification)</span>
                        <span className="sm-pill sm-pill-pass">
                          {currentEpoch.receipt.verdict} ({currentEpoch.receipt.coverage_score}%)
                        </span>
                      </div>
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
                            {currentEpoch.receipt.ac_matrix.map((row) => (
                              <tr key={row.ac_id}>
                                <td><strong>{row.ac_id}</strong></td>
                                <td>{row.requirement}</td>
                                <td>{row.status}</td>
                                <td>{Math.round(row.confidence * 100)}%</td>
                                <td>{row.evidence_refs.join(', ') || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {currentEpoch.autopsy && (
                    <div className="sm-card sm-mb-12">
                      <div className="sm-card-title">
                        <span>3-Lane Reopen Autopsy</span>
                        <span className="sm-pill sm-pill-blocked">
                          {currentEpoch.autopsy.from_status} → {currentEpoch.autopsy.to_status}
                        </span>
                      </div>
                      <p>
                        <strong>Primary Cause:</strong> {currentEpoch.autopsy.primary_cause}
                      </p>
                      <div className="sm-grid-2">
                        {currentEpoch.autopsy.lanes.map((lane) => (
                          <div key={lane.lane} className="sm-list-item">
                            <strong>{lane.lane}</strong> ({lane.severity})
                            <div className="sm-subtitle">{lane.findings.join(' ')}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <details className="sm-card sm-details">
                    <summary>
                      Engine Details (Vector Clock, Context Compression: {currentEpoch.lens.raw_estimated_tokens} → {currentEpoch.lens.estimated_tokens} tok / {currentEpoch.lens.savings_pct}% saved)
                    </summary>
                    <p className="sm-subtitle">
                      Role: {currentEpoch.lens.role} · Format: {currentEpoch.lens.format.toUpperCase()}
                      {currentEpoch.lens.toon_savings_pct !== undefined
                        ? ` · Tabular savings: -${currentEpoch.lens.toon_savings_pct}%`
                        : ''}
                    </p>
                    {currentEpoch.toon_preview && (
                      <pre className="sm-code">{currentEpoch.toon_preview}</pre>
                    )}
                  </details>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'health' && (
        <div className="sm-card sm-card-white">
          <div className="sm-card-title">
            <div className="sm-title-group">
              <span>Project Risk Heatmap</span>
              {isSandboxPreviewMode && <span className="sm-pill sm-pill-purple">DEMO PREVIEW</span>}
            </div>
            <div className="sm-actions">
              <button className="sm-btn" disabled={seedingDemo || !activeProjectKey} onClick={handleSeedDemo}>
                Seed Sample Tickets
              </button>
              <button className="sm-btn" disabled={seedingDemo || !activeProjectKey} onClick={handleResetDemo}>
                Reset Demo
              </button>
              <span>{heatmapIssues.length} issues</span>
            </div>
          </div>
          {heatmapIssues.length === 0 ? (
            <p className="sm-subtitle">
              {activeProjectKey ? (
                <>
                  No Jira tickets tracked in space {activeProjectKey} yet. Open any ticket in{' '}
                  {activeProjectKey}, click <strong>Seed Sample Tickets</strong>, or run the 4-Step Demo!
                </>
              ) : (
                <>No Jira spaces found yet — run the 4-Step Demo or create a Space.</>
              )}
            </p>
          ) : (
            <div className="sm-heatmap-grid">
              {heatmapIssues.map((iss) => (
                <div
                  key={iss.issue_key}
                  className={heatClass(iss.last_verdict, iss.reopen_count, iss.dead_end_count)}
                >
                  <div className="sm-title-group">
                    <strong>{iss.issue_key}</strong>
                    <span className="sm-pill sm-pill-brand">
                      Clock ({iss.clock.J},{iss.clock.C},{iss.clock.A})
                    </span>
                    {iss.last_verdict && (
                      <span className="sm-pill sm-pill-neutral">{iss.last_verdict}</span>
                    )}
                  </div>
                  <p className="sm-subtitle">{iss.issue_summary || iss.issue_status}</p>
                  <div className="sm-subtitle">
                    Lock: {iss.lease_holder ? `${iss.lease_holder.client}` : 'Free'} · Do Not Retry:{' '}
                    {iss.dead_end_count} · Reopens: {iss.reopen_count}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'graph' && (
        <div className="sm-card sm-card-white">
          <div className="sm-card-title">
            <div className="sm-title-group">
              <span>Linked Tickets Map</span>
              {isSandboxPreviewMode && <span className="sm-pill sm-pill-purple">DEMO PREVIEW</span>}
            </div>
            <span>{demoProjectKey}</span>
          </div>
          <BlastRadiusSvg
            centerKey={currentEpoch?.state.issue_key ?? demoProjectKey}
            centerLabel={
              currentEpoch?.state.issue_summary ??
              (activeProjectKey ? `Space ${activeProjectKey}` : 'Sandbox Preview')
            }
            verdict={currentEpoch?.verdict ?? `${heatmapIssues.length} ISSUES`}
            projectIssues={heatmapIssues}
            neighbors={currentEpoch?.state.neighbors}
            collisions={currentEpoch?.collisions}
          />
        </div>
      )}
    </div>
  );
};
