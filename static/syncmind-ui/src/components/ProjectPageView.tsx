import React, { useEffect, useState } from 'react';
import { invoke, router } from '@forge/bridge';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Database,
  ExternalLink,
  FileCode2,
  GitBranch,
  Info,
  LayoutGrid,
  Lock,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  XCircle
} from 'lucide-react';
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
import { BlastRadiusSvg } from './BlastRadiusSvg';
import { CopiedPill, IdeGlyph, SyncMindMark, Tooltip, useCopiedKey } from './UiPrimitives';

const MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';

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

function verdictPillClass(verdict?: string | null): string {
  if (verdict === 'PASS') return 'sm-pill sm-pill-pass';
  if (verdict === 'DRIFT') return 'sm-pill sm-pill-drift';
  if (verdict === 'BLOCKED') return 'sm-pill sm-pill-blocked';
  return 'sm-pill sm-pill-neutral';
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
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { copiedKey, markCopied } = useCopiedKey();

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

  const copyText = async (key: string, label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardFallback(null);
      markCopied(key);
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
      void copyText(`ide-${ide}`, `${spec.label} CLI command`, spec.cliCommand);
    } else {
      void copyText(`ide-${ide}`, `${spec.configFileName} fallback config`, spec.configJson);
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
      {/* Command Header */}
      <div className="sm-header">
        <div>
          <div className="sm-title-group">
            <SyncMindMark size={22} />
            <h2 className="sm-title">
              SyncMind Control Plane{activeProjectKey ? ` · Space ${activeProjectKey}` : ''}
            </h2>
            <Tooltip content="Runs deterministically on Atlassian Forge with zero third-party LLM egress.">
              <span className="sm-pill sm-pill-pass">Runs on Atlassian</span>
            </Tooltip>
          </div>
          <p className="sm-subtitle">
            Shared Dead-End Memory · Live Spec-Change Guard · Verified Requirement Proofs
          </p>
        </div>

        <div className="sm-actions">
          {isGlobalPage && accessibleProjects.length > 0 && (
            <Tooltip content="Switch active Jira space to inspect live working memory and risk heatmap.">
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
            </Tooltip>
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

          <Tooltip content="Run an interactive 4-step cross-agent handoff simulation with zero setup." align="end">
            <button
              className="sm-btn sm-btn-primary"
              disabled={runningSandbox}
              onClick={handleRunSandbox}
            >
              <Play size={13} strokeWidth={2.2} />
              {runningSandbox ? 'Running Walkthrough...' : 'Run 4-Step Demo'}
            </button>
          </Tooltip>

          <Tooltip content="1-click MCP setup for Cursor, Claude Code, Antigravity (agy), and VS Code." align="end">
            <button
              type="button"
              data-testid="connect-ide-btn"
              className={`sm-btn ${showOnboarding ? 'sm-ide-btn-active' : ''}`}
              onClick={() => setShowOnboarding((prev) => !prev)}
            >
              <Plug size={13} strokeWidth={2} />
              {showOnboarding ? 'Hide Setup Guide' : 'Connect IDE / Agent'}
            </button>
          </Tooltip>

          <Tooltip content="Reload live Jira space metrics from Forge KVS." align="end">
            <button
              className="sm-btn"
              disabled={loadingDash}
              onClick={() =>
                activeProjectKey ? void loadDashboard(activeProjectKey) : void discoverProjects()
              }
            >
              <RefreshCw size={13} strokeWidth={2} />
              Refresh
            </button>
          </Tooltip>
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
        {clarityBanner.tone === 'pass' ? (
          <CheckCircle2 size={15} className="sm-banner-icon" />
        ) : clarityBanner.tone === 'drift' ? (
          <AlertTriangle size={15} className="sm-banner-icon" />
        ) : (
          <Info size={15} className="sm-banner-icon" />
        )}
        <div>
          <strong>{clarityBanner.headline}</strong>
          {clarityBanner.detail && <div className="sm-subtitle">{clarityBanner.detail}</div>}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {error && (
          <motion.div
            key="cp-err"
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
            key="cp-notice"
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

      {/* Phase B — 1-Click IDE Onboarding Hub */}
      {showOnboarding && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          data-testid="onboarding-panel"
          className="sm-card sm-card-white sm-mb-12"
        >
          <div className="sm-card-title">
            <span className="sm-section-title">
              <Plug size={15} /> 1-Click IDE &amp; AI Agent Onboarding (Forge MCP)
            </span>
            <div className="sm-actions">
              <Tooltip content="Opens admin.atlassian.com in a new tab so you can enable SyncMind MCP tools once." align="end">
                <button
                  type="button"
                  data-testid="admin-mcp-shortcut"
                  className="sm-btn sm-btn-compact"
                  onClick={() => void handleOpenAdminMcp()}
                >
                  <ExternalLink size={12} /> Open Atlassian Admin MCP Settings
                </button>
              </Tooltip>
              <Tooltip content="Copy a ready-to-paste prompt that teaches any agent the 5-step SyncMind loop." align="end">
                <button
                  type="button"
                  className="sm-btn sm-btn-primary sm-btn-compact"
                  onClick={() =>
                    void copyText('starter-prompt', 'IDE MCP Starter Prompt', starterPrompt)
                  }
                >
                  {copiedKey === 'starter-prompt' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === 'starter-prompt' ? 'Copied Prompt' : 'Copy Starter Prompt'}
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="sm-stepper">
            <div className="sm-step-item">
              <span className="sm-step-num">1</span>
              <span>
                Enable <code>syncmind-mcp-server</code> in <code>admin.atlassian.com</code>
              </span>
            </div>
            <div className="sm-step-item">
              <span className="sm-step-num">2</span>
              <span>Click your IDE below to install or copy config</span>
            </div>
            <div className="sm-step-item">
              <span className="sm-step-num">3</span>
              <span>Drop agent rules into your repo</span>
            </div>
          </div>

          <p className="sm-meta-text sm-m0-mb8">
            Forge MCP Server Endpoint: <code>{MCP_ENDPOINT}</code> · Atlassian Admin path:{' '}
            <strong>Apps → Sites → [Your Site] → Connected apps</strong>
          </p>

          <div className="sm-ide-grid sm-mb-12">
            <Tooltip content="Launches Cursor's native MCP install deep-link and copies .cursor/mcp.json as backup." align="start">
              <a
                data-testid="ide-connect-cursor"
                className={`sm-ide-btn ${selectedIde === 'cursor' ? 'sm-ide-btn-active' : ''}`}
                href={ideSpecs.cursor.deepLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleIdeConnect('cursor')}
              >
                <div className="sm-ide-btn-top">
                  <span className="sm-ide-btn-title">
                    <IdeGlyph ide="cursor" size={16} />
                    {ideSpecs.cursor.label}
                  </span>
                  {copiedKey === 'ide-cursor' ? (
                    <CopiedPill visible />
                  ) : (
                    <span className="sm-pill sm-pill-brand">1-Click URI</span>
                  )}
                </div>
                <span className="sm-meta-text">{ideSpecs.cursor.shortDesc}</span>
              </a>
            </Tooltip>

            <Tooltip content="Copies the Claude Code HTTP MCP CLI command and shows the .mcp.json fallback.">
              <button
                type="button"
                data-testid="ide-connect-claude"
                className={`sm-ide-btn ${selectedIde === 'claude' ? 'sm-ide-btn-active' : ''}`}
                onClick={() => handleIdeConnect('claude')}
              >
                <div className="sm-ide-btn-top">
                  <span className="sm-ide-btn-title">
                    <IdeGlyph ide="claude" size={16} />
                    {ideSpecs.claude.label}
                  </span>
                  {copiedKey === 'ide-claude' ? (
                    <CopiedPill visible />
                  ) : (
                    <span className="sm-pill sm-pill-neutral">Copy CLI</span>
                  )}
                </div>
                <span className="sm-meta-text">{ideSpecs.claude.shortDesc}</span>
              </button>
            </Tooltip>

            <Tooltip content="Copies the Antigravity (agy) CLI helper and reveals mcp_config.json with serverUrl.">
              <button
                type="button"
                data-testid="ide-connect-agy"
                className={`sm-ide-btn ${selectedIde === 'agy' ? 'sm-ide-btn-active' : ''}`}
                onClick={() => handleIdeConnect('agy')}
              >
                <div className="sm-ide-btn-top">
                  <span className="sm-ide-btn-title">
                    <IdeGlyph ide="agy" size={16} />
                    {ideSpecs.agy.label}
                  </span>
                  {copiedKey === 'ide-agy' ? (
                    <CopiedPill visible />
                  ) : (
                    <span className="sm-pill sm-pill-neutral">Copy CLI</span>
                  )}
                </div>
                <span className="sm-meta-text">{ideSpecs.agy.shortDesc}</span>
              </button>
            </Tooltip>

            <Tooltip content="Launches VS Code's native vscode:mcp/install handler and displays .vscode/mcp.json." align="end">
              <a
                data-testid="ide-connect-vscode"
                className={`sm-ide-btn ${selectedIde === 'vscode' ? 'sm-ide-btn-active' : ''}`}
                href={ideSpecs.vscode.deepLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleIdeConnect('vscode')}
              >
                <div className="sm-ide-btn-top">
                  <span className="sm-ide-btn-title">
                    <IdeGlyph ide="vscode" size={16} />
                    {ideSpecs.vscode.label}
                  </span>
                  {copiedKey === 'ide-vscode' ? (
                    <CopiedPill visible />
                  ) : (
                    <span className="sm-pill sm-pill-brand">1-Click URI</span>
                  )}
                </div>
                <span className="sm-meta-text">{ideSpecs.vscode.shortDesc}</span>
              </a>
            </Tooltip>
          </div>

          <div className="sm-card-sunken sm-mb-12">
            <div className="sm-card-title">
              <span className="sm-section-title">
                <FileCode2 size={14} /> {activeIdeSpec.label} — Manual Fallback (
                {activeIdeSpec.configFileName})
              </span>
              <div className="sm-actions">
                {activeIdeSpec.cliCommand && (
                  <button
                    type="button"
                    className="sm-btn sm-btn-compact"
                    onClick={() =>
                      void copyText('fallback-cli', `${activeIdeSpec.label} CLI`, activeIdeSpec.cliCommand!)
                    }
                  >
                    {copiedKey === 'fallback-cli' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'fallback-cli' ? 'Copied CLI' : 'Copy CLI Command'}
                  </button>
                )}
                <button
                  type="button"
                  className="sm-btn sm-btn-compact"
                  onClick={() =>
                    void copyText('fallback-json', activeIdeSpec.configFileName, activeIdeSpec.configJson)
                  }
                >
                  {copiedKey === 'fallback-json' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === 'fallback-json' ? 'Copied JSON' : `Copy ${activeIdeSpec.configFileName}`}
                </button>
              </div>
            </div>
            {activeIdeSpec.cliCommand && (
              <pre className="sm-code sm-m0-mb8">{activeIdeSpec.cliCommand}</pre>
            )}
            <pre className="sm-code">{activeIdeSpec.configJson}</pre>
          </div>

          <div className="sm-card-sunken">
            <div className="sm-composer-bar">
              <div>
                <span className="sm-section-title">
                  Step 3 — Add Agent Working-Memory Rules to Your Repo
                </span>
                <div className="sm-subtitle">
                  Teaches your IDE agent to run preflight, claim locks, save dead-ends, and submit AC proofs automatically.
                </div>
              </div>
              <div className="sm-actions">
                <Tooltip content="Copy the mandatory 5-step SyncMind protocol formatted for Cursor (.cursorrules).">
                  <button
                    type="button"
                    data-testid="copy-rules-cursorrules"
                    className="sm-btn sm-btn-compact"
                    onClick={() =>
                      void copyText('rules-cursor', '.cursorrules template', cursorRulesText)
                    }
                  >
                    {copiedKey === 'rules-cursor' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'rules-cursor' ? 'Copied .cursorrules' : 'Copy .cursorrules'}
                  </button>
                </Tooltip>
                <Tooltip content="Copy the mandatory 5-step SyncMind protocol formatted for Claude Code (CLAUDE.md)." align="end">
                  <button
                    type="button"
                    data-testid="copy-rules-claudemd"
                    className="sm-btn sm-btn-compact"
                    onClick={() => void copyText('rules-claude', 'CLAUDE.md template', claudeMdText)}
                  >
                    {copiedKey === 'rules-claude' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'rules-claude' ? 'Copied CLAUDE.md' : 'Copy CLAUDE.md'}
                  </button>
                </Tooltip>
              </div>
            </div>
            {clipboardFallback && (
              <div className="sm-mt-12" data-testid="clipboard-fallback-box">
                <div className="sm-card-title">
                  <span>{clipboardFallback.label} (Select &amp; Copy)</span>
                  <button
                    type="button"
                    className="sm-btn sm-btn-compact"
                    onClick={() => setClipboardFallback(null)}
                  >
                    Dismiss
                  </button>
                </div>
                <pre className="sm-code">{clipboardFallback.text}</pre>
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* Unified 4-Metric KPI Ribbon */}
      <div className="sm-kpi-ribbon">
        <div className="sm-kpi-cell">
          <div className="sm-kpi-head">
            <span>Tracked Tickets</span>
            <Database size={13} />
          </div>
          <div className="sm-kpi-value">{dashboard?.stats.total_issues ?? 0}</div>
          <div className="sm-meta-text">
            {activeProjectKey ? `Space ${activeProjectKey}` : 'Interactive Demo'}
            {isSandboxPreviewMode ? ` (+${previewIssues.length} preview)` : ''}
          </div>
        </div>

        <div className="sm-kpi-cell">
          <div className="sm-kpi-head">
            <span data-testid="clarity-lock-heading">Who Is Working Now</span>
            <Lock size={13} />
          </div>
          <div className="sm-kpi-value">{dashboard?.stats.active_leases ?? 0}</div>
          <div className="sm-meta-text">Active agent locks preventing overwrites</div>
        </div>

        <div className="sm-kpi-cell">
          <div className="sm-kpi-head">
            <span data-testid="clarity-dead-ends-heading">Known Dead-Ends to Avoid</span>
            <Ban size={13} />
          </div>
          <div className="sm-kpi-value">{dashboard?.stats.total_dead_ends ?? 0}</div>
          <div className="sm-meta-text">Failed paths permanently blocked from retry</div>
        </div>

        <div className="sm-kpi-cell">
          <div className="sm-kpi-head">
            <span data-testid="clarity-checklist-heading">Acceptance Criteria Alerts</span>
            <ShieldAlert size={13} />
          </div>
          <div className="sm-kpi-value">
            {(dashboard?.stats.drift_or_blocked ?? 0) + (dashboard?.stats.total_reopens ?? 0)}
          </div>
          <div className="sm-meta-text">Spec changes, blockers &amp; reopen reviews</div>
        </div>
      </div>

      {/* Animated Underline Tab Bar */}
      <div className="sm-tabs">
        <button
          className={`sm-tab ${tab === 'sandbox' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('sandbox')}
        >
          <Play size={13} />
          4-Step Interactive Demo
          {tab === 'sandbox' && (
            <motion.span layoutId="sm-cp-tab-indicator" className="sm-tab-indicator" />
          )}
        </button>

        <button
          className={`sm-tab ${tab === 'health' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('health')}
        >
          <LayoutGrid size={13} />
          Project Risk Heatmap ({heatmapIssues.length})
          {tab === 'health' && (
            <motion.span layoutId="sm-cp-tab-indicator" className="sm-tab-indicator" />
          )}
        </button>

        <button
          className={`sm-tab ${tab === 'graph' ? 'sm-tab-active' : ''}`}
          onClick={() => setTab('graph')}
        >
          <GitBranch size={13} />
          Linked Tickets Map
          {tab === 'graph' && (
            <motion.span layoutId="sm-cp-tab-indicator" className="sm-tab-indicator" />
          )}
        </button>
      </div>

      {tab === 'sandbox' && (
        <div>
          {!sandbox ? (
            <div className="sm-card sm-card-white">
              <div className="sm-card-title">
                <span className="sm-section-title">30-Second Cross-Agent Walkthrough</span>
                <div className="sm-actions">
                  <button
                    className="sm-btn sm-btn-primary"
                    disabled={runningSandbox}
                    onClick={handleRunSandbox}
                  >
                    <Play size={13} /> Run 4-Step Demo Now
                  </button>
                  <Tooltip content="Writes two sample tickets into this Jira space's KVS storage for live heatmap testing." align="end">
                    <button
                      className="sm-btn"
                      disabled={seedingDemo || !activeProjectKey}
                      onClick={handleSeedDemo}
                    >
                      {seedingDemo ? 'Seeding...' : 'Seed Sample Tickets'}
                    </button>
                  </Tooltip>
                </div>
              </div>
              <p className="sm-subtitle sm-m0-mb8">
                Watch two coding agents and the Shadow Reviewer collaborate on a real feature handoff with zero external setup:
              </p>
              <div className="sm-grid-2">
                <div className="sm-list-item">
                  <strong>1. Shared Dead-End Memory &amp; Redaction</strong>
                  <div className="sm-subtitle">
                    Cursor hits a failing Redis approach (saved permanently so nobody repeats it) while an accidental secret token is scrubbed before storage.
                  </div>
                </div>
                <div className="sm-list-item">
                  <strong>2. Conflict Guard &amp; Handoff</strong>
                  <div className="sm-subtitle">
                    Claude Code is blocked from overwriting Cursor&apos;s active lock, inherits the dead-end guardrail, and detects a sibling conflict on <code>{demoProjectKey}-100</code>.
                  </div>
                </div>
                <div className="sm-list-item">
                  <strong>3. Mid-Flight Spec Guard &amp; Audit Proof</strong>
                  <div className="sm-subtitle">
                    PM adds a new requirement and updates the linked Confluence spec mid-coding → stale assumptions are flagged → updated tests reach 100% verified.
                  </div>
                </div>
                <div className="sm-list-item">
                  <strong>4. Reopen Root-Cause Review</strong>
                  <div className="sm-subtitle">
                    When the ticket reopens, SyncMind attributes causes across Spec Changes, Agent Handoffs, and Proof Gaps.
                  </div>
                </div>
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
                    <div className="sm-composer-bar">
                      <strong>Step {ep.epoch}</strong>
                      <span className={verdictPillClass(ep.verdict)}>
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
                        Dead-Ends: {currentEpoch.dead_end_count}
                      </span>
                      <span className="sm-pill sm-pill-purple">
                        Secrets Scrubbed: {currentEpoch.redaction_count}
                      </span>
                      <span className={verdictPillClass(currentEpoch.verdict)}>
                        {getPlainVerdictLabel(currentEpoch.verdict)} ({currentEpoch.coverage_score}%)
                      </span>
                      {activeEpoch > 1 && (
                        <button
                          className="sm-btn sm-btn-compact"
                          onClick={() => setActiveEpoch(activeEpoch - 1)}
                        >
                          <ArrowLeft size={12} /> Prev
                        </button>
                      )}
                      {activeEpoch < 4 && (
                        <button
                          className="sm-btn sm-btn-primary sm-btn-compact"
                          onClick={() => setActiveEpoch(activeEpoch + 1)}
                        >
                          Next <ArrowRight size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  {currentEpoch.collisions.length > 0 && (
                    <div className="sm-banner sm-banner-error">
                      <ShieldAlert size={15} className="sm-banner-icon" />
                      <span>
                        <strong>Sibling Ticket Conflict Detected:</strong>{' '}
                        {currentEpoch.collisions.map((c) => c.summary).join(' | ')}
                      </span>
                    </div>
                  )}

                  <div className="sm-workspace-grid">
                    <div className="sm-card-sunken">
                      <div className="sm-card-title">What Happened</div>
                      <ul className="sm-list">
                        {currentEpoch.events.map((ev, i) => (
                          <li key={i} className="sm-list-item">
                            {ev}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="sm-card-sunken">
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
                    <div className="sm-card-sunken sm-mb-12">
                      <div className="sm-card-title">
                        <span className="sm-section-title">
                          <ShieldCheck size={14} /> Acceptance Criteria Verification
                        </span>
                        <span className={verdictPillClass(currentEpoch.receipt.verdict)}>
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
                              <th>Conf.</th>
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
                    <div className="sm-card-sunken sm-mb-12">
                      <div className="sm-card-title">
                        <span>Reopen Root-Cause Review</span>
                        <span className="sm-pill sm-pill-blocked">
                          {currentEpoch.autopsy.from_status} → {currentEpoch.autopsy.to_status}
                        </span>
                      </div>
                      <p className="sm-m0-mb8">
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
                    <summary>
                      <span className="sm-title-group">
                        <SlidersHorizontal size={13} />
                        <span>
                          Engine Details (Vector Clock, Token Compression &amp; Kernel Telemetry)
                        </span>
                      </span>
                      <ChevronDown size={14} />
                    </summary>
                    <p className="sm-meta-text">
                      Vector Clock: (J:{currentEpoch.clock.J}, C:{currentEpoch.clock.C}, A:
                      {currentEpoch.clock.A}) · Role: {currentEpoch.lens.role} · Format:{' '}
                      {currentEpoch.lens.format.toUpperCase()} · Tokens:{' '}
                      {currentEpoch.lens.raw_estimated_tokens} →{' '}
                      {currentEpoch.lens.estimated_tokens} ({currentEpoch.lens.savings_pct}% saved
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
              <span className="sm-section-title">
                <LayoutGrid size={14} /> Project Risk Heatmap
              </span>
              {isSandboxPreviewMode && <span className="sm-pill sm-pill-purple">DEMO PREVIEW</span>}
              <span className="sm-meta-text">{heatmapIssues.length} ticket(s)</span>
            </div>
            <div className="sm-actions">
              <Tooltip content="Seed two sample Jira records into Forge KVS for quick exploration.">
                <button
                  className="sm-btn sm-btn-compact"
                  disabled={seedingDemo || !activeProjectKey}
                  onClick={handleSeedDemo}
                >
                  Seed Sample Tickets
                </button>
              </Tooltip>
              <Tooltip content="Remove seeded demo records from Forge KVS." align="end">
                <button
                  className="sm-btn sm-btn-compact"
                  disabled={seedingDemo || !activeProjectKey}
                  onClick={handleResetDemo}
                >
                  <RotateCcw size={12} /> Reset Demo
                </button>
              </Tooltip>
            </div>
          </div>
          {heatmapIssues.length === 0 ? (
            <div className="sm-empty-state">
              {activeProjectKey ? (
                <span>
                  No Jira tickets tracked in space <strong>{activeProjectKey}</strong> yet. Open
                  any ticket, click <strong>Seed Sample Tickets</strong>, or run the 4-Step Demo.
                </span>
              ) : (
                <span>No Jira spaces found yet — run the 4-Step Demo or create a Space.</span>
              )}
            </div>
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
                  <div className="sm-composer-bar">
                    <div className="sm-title-group">
                      <strong>{iss.issue_key}</strong>
                      <span className={verdictPillClass(iss.last_verdict)}>
                        {getPlainVerdictLabel(iss.last_verdict)}
                      </span>
                    </div>
                    {!isSandboxPreviewMode ? (
                      <span className="sm-meta-text" style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                        Open <ArrowUpRight size={12} />
                      </span>
                    ) : (
                      <span className="sm-meta-text">Preview</span>
                    )}
                  </div>
                  <div className="sm-subtitle">{iss.issue_summary || iss.issue_status}</div>
                  <div className="sm-heat-footer">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        className={`sm-status-dot ${
                          iss.lease_holder ? 'sm-status-dot-live' : 'sm-status-dot-idle'
                        }`}
                      />
                      {iss.lease_holder ? iss.lease_holder.client : 'Unlocked'}
                    </span>
                    <span>
                      Dead-ends: {iss.dead_end_count} · Reopens: {iss.reopen_count}
                    </span>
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
              <span className="sm-section-title">
                <GitBranch size={14} /> Linked Tickets Map
              </span>
              {isSandboxPreviewMode && <span className="sm-pill sm-pill-purple">DEMO PREVIEW</span>}
            </div>
            <span className="sm-meta-text">{demoProjectKey}</span>
          </div>
          <BlastRadiusSvg
            centerKey={currentEpoch?.state.issue_key ?? demoProjectKey}
            centerLabel={
              currentEpoch?.state.issue_summary ??
              (activeProjectKey ? `Space ${activeProjectKey}` : 'Sandbox Preview')
            }
            verdict={currentEpoch?.verdict ?? `${heatmapIssues.length} TICKETS`}
            projectIssues={heatmapIssues}
            neighbors={currentEpoch?.state.neighbors}
            collisions={currentEpoch?.collisions}
          />
        </div>
      )}
    </div>
  );
};
