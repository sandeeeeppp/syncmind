import React, { useEffect, useState } from 'react';
import { invoke, router } from '@forge/bridge';
import type { ProjectDashboardData, SandboxEpochSnapshot, SandboxSimulationResult } from '../types';
import {
  getControlPlaneClarityBanner,
  getPlainVerdictLabel,
  openHeatmapIssue
} from '../utils/clarity';
import {
  ADMIN_MCP_URL,
  buildClaudeMdTemplate,
  buildCursorRulesTemplate,
  buildIdeConnectSpecs,
  buildStarterPrompt,
  openAdminMcpSettings,
  type IdeTargetId
} from '../utils/onboarding';

const MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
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
  if (verdict === 'BLOCKED' || reopenCount > 0) return 'sm-heat-cell sm-heat-btn sm-heat-high';
  if (verdict === 'DRIFT' || deadEnds > 0) return 'sm-heat-cell sm-heat-btn sm-heat-med';
  return 'sm-heat-cell sm-heat-btn sm-heat-low';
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
  const [selectedIde, setSelectedIde] = useState<IdeTargetId>('cursor');
  const [clipboardFallback, setClipboardFallback] = useState<{ label: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const demoProjectKey = activeProjectKey || 'SANDBOX';
  const ideSpecs = buildIdeConnectSpecs(MCP_ENDPOINT);
  const activeIdeSpec = ideSpecs[selectedIde];
  const cursorRulesText = buildCursorRulesTemplate(MCP_ENDPOINT);
  const claudeMdText = buildClaudeMdTemplate(MCP_ENDPOINT);
  const starterPrompt = buildStarterPrompt(demoProjectKey, MCP_ENDPOINT);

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
      setClipboardFallback(null);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setClipboardFallback({ label, text });
      setNotice(`${label} shown below (clipboard unavailable in iframe — select & copy).`);
    }
  };

  const handleIdeConnect = (ide: IdeTargetId) => {
    setSelectedIde(ide);
    const spec = ideSpecs[ide];
    if (spec.cliCommand) {
      void copyText(`${spec.label} CLI command`, spec.cliCommand);
    } else {
      void copyText(`${spec.configFileName} fallback config`, spec.configJson);
    }
  };

  const handleOpenAdminMcp = async () => {
    try {
      await openAdminMcpSettings((url) => router.open(url));
      setNotice(
        'Opened Atlassian Admin (admin.atlassian.com) — enable syncmind-mcp-server under Apps → Sites → Connected apps.'
      );
    } catch {
      setNotice(
        `Open ${ADMIN_MCP_URL} in a new tab → Apps → Sites → [Your Site] → Connected apps → enable syncmind-mcp-server.`
      );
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

  const clarityBanner = getControlPlaneClarityBanner(
    dashboard?.stats,
    activeProjectKey,
    isSandboxPreviewMode
  );

  const handleHeatmapCardClick = async (issueKey: string) => {
    try {
      const outcome = await openHeatmapIssue(issueKey, isSandboxPreviewMode, (loc) =>
        router.open(loc)
      );
      if (!outcome.navigated && outcome.notice) {
        setNotice(outcome.notice);
      }
    } catch {
      setNotice(`Unable to navigate directly to ${issueKey} from this view.`);
    }
  };

  return (
    <div className="sm-shell">
      <div className="sm-header">
        <div>
          <div className="sm-title-group">
            <h2 className="sm-title">
              SyncMind Control Plane{activeProjectKey ? ` · Space ${activeProjectKey}` : ''}
            </h2>
            <span className="sm-pill sm-pill-brand">Zero External AI Calls</span>
            <span className="sm-pill sm-pill-pass">Runs on Atlassian Ready</span>
          </div>
          <p className="sm-subtitle">
            Shared Dead-End Memory · Live Spec-Change Guard · Verified Requirement Proofs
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
            type="button"
            data-testid="connect-ide-btn"
            className="sm-btn"
            onClick={() => setShowOnboarding((prev) => !prev)}
          >
            {showOnboarding ? 'Hide Setup Guide' : 'Connect IDE / Agent'}
          </button>
          <button
            className="sm-btn"
            disabled={loadingDash}
            onClick={() =>
              activeProjectKey ? void loadDashboard(activeProjectKey) : void discoverProjects()
            }
          >
            Refresh
          </button>
        </div>
      </div>

      {/* 5-Second Plain-English Status Banner */}
      <div
        data-testid="clarity-status-banner"
        className={`sm-banner ${
          clarityBanner.tone === 'drift'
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
        <div data-testid="onboarding-panel" className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title">
            <span>1-Click IDE &amp; AI Agent Onboarding (Forge MCP)</span>
            <div className="sm-actions">
              <button
                type="button"
                data-testid="admin-mcp-shortcut"
                className="sm-btn"
                onClick={() => void handleOpenAdminMcp()}
              >
                Open Atlassian Admin MCP Settings
              </button>
              <button
                type="button"
                className="sm-btn sm-btn-primary"
                onClick={() => void copyText('IDE MCP Starter Prompt', starterPrompt)}
              >
                Copy Starter Prompt
              </button>
            </div>
          </div>

          <p className="sm-subtitle sm-m0-mb8">
            <strong>Step 1 (Site Admin — once):</strong> Open <code>admin.atlassian.com</code> →{' '}
            <strong>Apps → Sites → [Your Site] → Connected apps</strong> → enable{' '}
            <code>syncmind-mcp-server</code> tools.
          </p>
          <p className="sm-subtitle sm-m0-mb8">
            <strong>Step 2 (Connect your IDE — 1 click):</strong> Endpoint{' '}
            <code>{MCP_ENDPOINT}</code>
          </p>

          <div className="sm-ide-grid sm-mb-12">
            <a
              data-testid="ide-connect-cursor"
              className={`sm-btn sm-ide-btn ${selectedIde === 'cursor' ? 'sm-ide-btn-active' : ''}`}
              href={ideSpecs.cursor.deepLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleIdeConnect('cursor')}
            >
              <strong>{ideSpecs.cursor.label}</strong>
              <span className="sm-subtitle">{ideSpecs.cursor.shortDesc}</span>
            </a>

            <button
              type="button"
              data-testid="ide-connect-claude"
              className={`sm-btn sm-ide-btn ${selectedIde === 'claude' ? 'sm-ide-btn-active' : ''}`}
              onClick={() => handleIdeConnect('claude')}
            >
              <strong>{ideSpecs.claude.label}</strong>
              <span className="sm-subtitle">{ideSpecs.claude.shortDesc}</span>
            </button>

            <button
              type="button"
              data-testid="ide-connect-agy"
              className={`sm-btn sm-ide-btn ${selectedIde === 'agy' ? 'sm-ide-btn-active' : ''}`}
              onClick={() => handleIdeConnect('agy')}
            >
              <strong>{ideSpecs.agy.label}</strong>
              <span className="sm-subtitle">{ideSpecs.agy.shortDesc}</span>
            </button>

            <a
              data-testid="ide-connect-vscode"
              className={`sm-btn sm-ide-btn ${selectedIde === 'vscode' ? 'sm-ide-btn-active' : ''}`}
              href={ideSpecs.vscode.deepLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleIdeConnect('vscode')}
            >
              <strong>{ideSpecs.vscode.label}</strong>
              <span className="sm-subtitle">{ideSpecs.vscode.shortDesc}</span>
            </a>
          </div>

          <div className="sm-card sm-mb-12">
            <div className="sm-card-title">
              <span>
                {activeIdeSpec.label} — Manual Fallback ({activeIdeSpec.configFileName})
              </span>
              <div className="sm-actions">
                {activeIdeSpec.cliCommand && (
                  <button
                    type="button"
                    className="sm-btn"
                    onClick={() =>
                      void copyText(`${activeIdeSpec.label} CLI`, activeIdeSpec.cliCommand!)
                    }
                  >
                    Copy CLI Command
                  </button>
                )}
                <button
                  type="button"
                  className="sm-btn"
                  onClick={() =>
                    void copyText(activeIdeSpec.configFileName, activeIdeSpec.configJson)
                  }
                >
                  Copy {activeIdeSpec.configFileName}
                </button>
              </div>
            </div>
            {activeIdeSpec.cliCommand && (
              <pre className="sm-code sm-m0-mb8">{activeIdeSpec.cliCommand}</pre>
            )}
            <pre className="sm-code">{activeIdeSpec.configJson}</pre>
          </div>

          <div className="sm-card">
            <div className="sm-card-title">
              <span>Step 3 — Add Agent Working-Memory Rules to Your Repo</span>
              <div className="sm-actions">
                <button
                  type="button"
                  data-testid="copy-rules-cursorrules"
                  className="sm-btn"
                  onClick={() => void copyText('.cursorrules template', cursorRulesText)}
                >
                  Copy .cursorrules
                </button>
                <button
                  type="button"
                  data-testid="copy-rules-claudemd"
                  className="sm-btn"
                  onClick={() => void copyText('CLAUDE.md template', claudeMdText)}
                >
                  Copy CLAUDE.md
                </button>
              </div>
            </div>
            <p className="sm-subtitle">
              Ensures every coding session runs preflight, claims a lock, saves dead-ends, submits AC proofs, and hands off cleanly.
            </p>
            {clipboardFallback && (
              <div className="sm-mt-12" data-testid="clipboard-fallback-box">
                <div className="sm-card-title">
                  <span>{clipboardFallback.label} (Select &amp; Copy)</span>
                  <button
                    type="button"
                    className="sm-btn"
                    onClick={() => setClipboardFallback(null)}
                  >
                    Dismiss
                  </button>
                </div>
                <pre className="sm-code">{clipboardFallback.text}</pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top KPI Cards — Plain-English 5-Second Clarity */}
      <div className="sm-grid-4">
        <div className="sm-card">
          <div className="sm-card-title">Tracked Tickets</div>
          <div className="sm-kpi-value">{dashboard?.stats.total_issues ?? 0}</div>
          <div className="sm-subtitle">
            {activeProjectKey ? `Space ${activeProjectKey}` : 'Interactive Demo'}
            {isSandboxPreviewMode ? ` (+${previewIssues.length} preview)` : ''}
          </div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title" data-testid="clarity-lock-heading">
            Who Is Working Now
          </div>
          <div className="sm-kpi-value">{dashboard?.stats.active_leases ?? 0}</div>
          <div className="sm-subtitle">Active agent locks preventing overwrites</div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title" data-testid="clarity-dead-ends-heading">
            Known Dead-Ends to Avoid
          </div>
          <div className="sm-kpi-value">{dashboard?.stats.total_dead_ends ?? 0}</div>
          <div className="sm-subtitle">Failed paths permanently blocked from retry</div>
        </div>
        <div className="sm-card">
          <div className="sm-card-title" data-testid="clarity-checklist-heading">
            Acceptance Criteria Alerts
          </div>
          <div className="sm-kpi-value">
            {(dashboard?.stats.drift_or_blocked ?? 0) + (dashboard?.stats.total_reopens ?? 0)}
          </div>
          <div className="sm-subtitle">Spec changes, blockers &amp; reopen reviews</div>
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
                Click <strong>Run 4-Step Demo</strong> above to watch two coding agents and the
                Shadow Reviewer collaborate on a real feature handoff with zero setup:
              </p>
              <ol>
                <li>
                  <strong>Step 1 — Shared Dead-End Memory &amp; Redaction:</strong> Cursor hits a
                  failing Redis approach (saved as a permanent dead-end) while an accidental secret
                  token is scrubbed before storage.
                </li>
                <li>
                  <strong>Step 2 — Conflict Guard &amp; Handoff:</strong> Claude Code is blocked
                  from overwriting Cursor&apos;s active lock, then inherits the dead-end warning and
                  spots a conflicting decision on sibling ticket <code>{demoProjectKey}-100</code>.
                </li>
                <li>
                  <strong>Step 3 — Mid-Flight Spec Guard &amp; Audit Proof:</strong> PM adds a new
                  requirement and updates the linked Confluence spec mid-coding → SyncMind flags
                  stale assumptions → updated tests achieve 100% verified status.
                </li>
                <li>
                  <strong>Step 4 — Reopen Root-Cause Review:</strong> When the ticket reopens,
                  SyncMind breaks down causes across Spec Changes, Agent Handoffs, and Proof Gaps.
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
                        {getPlainVerdictLabel(ep.verdict)}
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
                        Dead-Ends Guarded: {currentEpoch.dead_end_count}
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
                        {getPlainVerdictLabel(currentEpoch.verdict)} ({currentEpoch.coverage_score}%)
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
                      <strong>Sibling Ticket Conflict Detected:</strong>{' '}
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
                        <span>Acceptance Criteria Verification</span>
                        <span className="sm-pill sm-pill-pass">
                          {getPlainVerdictLabel(currentEpoch.receipt.verdict)} (
                          {currentEpoch.receipt.coverage_score}%)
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
                                <td>
                                  <strong>{row.ac_id}</strong>
                                </td>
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
                        <span>Reopen Root-Cause Review</span>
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

                  <details className="sm-card sm-details" data-testid="engine-details">
                    <summary>Engine Details (Vector Clock, Token Compression &amp; Kernel Telemetry)</summary>
                    <p className="sm-subtitle">
                      Vector Clock: (J:{currentEpoch.clock.J}, C:{currentEpoch.clock.C}, A:
                      {currentEpoch.clock.A}) · Role: {currentEpoch.lens.role} · Format:{' '}
                      {currentEpoch.lens.format.toUpperCase()} · Tokens:{' '}
                      {currentEpoch.lens.raw_estimated_tokens} → {currentEpoch.lens.estimated_tokens}{' '}
                      ({currentEpoch.lens.savings_pct}% saved
                      {currentEpoch.lens.toon_savings_pct !== undefined
                        ? `, TOON -${currentEpoch.lens.toon_savings_pct}%`
                        : ''}
                      ) · Reconciliation: Jaccard ≥ 0.72 + clause polarity guard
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
              <button
                className="sm-btn"
                disabled={seedingDemo || !activeProjectKey}
                onClick={handleSeedDemo}
              >
                Seed Sample Tickets
              </button>
              <button
                className="sm-btn"
                disabled={seedingDemo || !activeProjectKey}
                onClick={handleResetDemo}
              >
                Reset Demo
              </button>
              <span>{heatmapIssues.length} tickets</span>
            </div>
          </div>
          {heatmapIssues.length === 0 ? (
            <p className="sm-subtitle">
              {activeProjectKey ? (
                <>
                  No Jira tickets tracked in space {activeProjectKey} yet. Open any ticket in{' '}
                  {activeProjectKey}, click <strong>Seed Sample Tickets</strong>, or run the 4-Step
                  Demo!
                </>
              ) : (
                <>No Jira spaces found yet — run the 4-Step Demo or create a Space.</>
              )}
            </p>
          ) : (
            <div className="sm-heatmap-grid">
              {heatmapIssues.map((iss) => (
                <button
                  key={iss.issue_key}
                  type="button"
                  data-testid={`heatmap-card-${iss.issue_key}`}
                  className={heatClass(iss.last_verdict, iss.reopen_count, iss.dead_end_count)}
                  onClick={() => void handleHeatmapCardClick(iss.issue_key)}
                >
                  <div className="sm-title-group">
                    <strong>{iss.issue_key}</strong>
                    <span className="sm-pill sm-pill-neutral">
                      {getPlainVerdictLabel(iss.last_verdict)}
                    </span>
                    {!isSandboxPreviewMode && (
                      <span className="sm-pill sm-pill-brand">Open Ticket →</span>
                    )}
                  </div>
                  <p className="sm-subtitle">{iss.issue_summary || iss.issue_status}</p>
                  <div className="sm-subtitle">
                    {iss.lease_holder ? `Locked by ${iss.lease_holder.client}` : 'Unlocked'} ·
                    Dead-ends: {iss.dead_end_count} · Reopens: {iss.reopen_count}
                  </div>
                </button>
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
