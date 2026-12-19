import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  HelpCircle,
  Info,
  LayoutGrid,
  Loader2,
  Lock,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle
} from 'lucide-react';
import type {
  IssueIndexSummary,
  ProjectDashboardData,
  SandboxEpochSnapshot,
  SandboxSimulationResult
} from '../types';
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
import {
  CopiedPill,
  IdeGlyph,
  InlineConfirmBar,
  Keycap,
  LoadingSkeletonView,
  SPRING_SOFT,
  SPRING_TACTILE,
  SlideOverDrawer,
  StatusPill,
  SyncMindMark,
  ToastStack,
  Tooltip,
  type StatusPillTone,
  useCopiedKey,
  useToastQueue
} from './UiPrimitives';

const MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
const WELCOME_DISMISSED_STORAGE_KEY = 'syncmind-welcome-dismissed';

interface AccessibleProject {
  id?: string;
  key: string;
  name: string;
}

interface ProjectPageViewProps {
  projectKey: string;
  isGlobalPage?: boolean;
}

type WorkspaceTab = 'health' | 'graph';
type DrawerMode = 'connect' | 'tour';
type FailedAction = 'discover' | 'dashboard' | 'sandbox' | 'seed' | 'reset';

type HeatmapFilter =
  | 'all'
  | 'alerts'
  | 'blocked'
  | 'drift'
  | 'pass'
  | 'locked'
  | 'dead-ends';

function matchesHeatmapFilter(iss: IssueIndexSummary, filter: HeatmapFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'alerts') {
    return iss.last_verdict === 'BLOCKED' || iss.last_verdict === 'DRIFT' || iss.reopen_count > 0;
  }
  if (filter === 'blocked') return iss.last_verdict === 'BLOCKED';
  if (filter === 'drift') return iss.last_verdict === 'DRIFT';
  if (filter === 'pass') return iss.last_verdict === 'PASS';
  if (filter === 'locked') return Boolean(iss.lease_holder);
  if (filter === 'dead-ends') return iss.dead_end_count > 0;
  return true;
}

function heatClass(verdict: string | null, reopenCount: number, deadEnds: number): string {
  if (verdict === 'BLOCKED' || reopenCount > 0) return 'sm-heat-cell sm-heat-btn sm-heat-high';
  if (verdict === 'DRIFT' || deadEnds > 0) return 'sm-heat-cell sm-heat-btn sm-heat-med';
  return 'sm-heat-cell sm-heat-btn sm-heat-low';
}

function verdictTone(verdict?: string | null): StatusPillTone {
  if (verdict === 'PASS') return 'pass';
  if (verdict === 'DRIFT') return 'drift';
  if (verdict === 'BLOCKED') return 'blocked';
  return 'neutral';
}

export const ProjectPageView: React.FC<ProjectPageViewProps> = ({
  projectKey: initialProjectKey,
  isGlobalPage = false
}) => {
  const [activeProjectKey, setActiveProjectKey] = useState(initialProjectKey);
  const [spaceInput, setSpaceInput] = useState(initialProjectKey);
  const [showCustomSpace, setShowCustomSpace] = useState(false);
  const [confirmDiscardSpace, setConfirmDiscardSpace] = useState(false);
  const [accessibleProjects, setAccessibleProjects] = useState<AccessibleProject[]>([]);
  const [discoveryDone, setDiscoveryDone] = useState(!isGlobalPage && Boolean(initialProjectKey));
  const [tab, setTab] = useState<WorkspaceTab>('health');
  const [heatmapQuery, setHeatmapQuery] = useState('');
  const [heatmapFilter, setHeatmapFilter] = useState<HeatmapFilter>('all');
  const [dashboard, setDashboard] = useState<ProjectDashboardData | null>(null);
  const [sandbox, setSandbox] = useState<SandboxSimulationResult | null>(null);
  const [activeEpoch, setActiveEpoch] = useState<number>(1);
  const [loadingDash, setLoadingDash] = useState(true);
  const [runningSandbox, setRunningSandbox] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [confirmResetDemo, setConfirmResetDemo] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>('connect');
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(WELCOME_DISMISSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [selectedIde, setSelectedIde] = useState<IdeTargetId>('cursor');
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3>(1);
  const [ideInteracted, setIdeInteracted] = useState(false);
  const [mcpInteracted, setMcpInteracted] = useState(false);
  const [rulesCopied, setRulesCopied] = useState(false);
  const [explicitAllFilter, setExplicitAllFilter] = useState(false);
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<FailedAction>('dashboard');

  const { copiedKey, markCopied } = useCopiedKey();
  const { toasts, pushToast, dismissToast } = useToastQueue();

  const sandboxRef = useRef<SandboxSimulationResult | null>(null);
  const drawerContentRef = useRef<HTMLDivElement | null>(null);
  const onboardingStep1Ref = useRef<HTMLDivElement | null>(null);
  const onboardingStep2Ref = useRef<HTMLDivElement | null>(null);
  const onboardingStep3Ref = useRef<HTMLDivElement | null>(null);
  const heatmapSearchRef = useRef<HTMLInputElement | null>(null);
  const customSpaceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    sandboxRef.current = sandbox;
  }, [sandbox]);

  useEffect(() => {
    if (!showOnboarding) return;
    const scrollParent = drawerContentRef.current?.closest('.sm-drawer-body');
    if (scrollParent) {
      scrollParent.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      drawerContentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [activeEpoch, drawerMode, showOnboarding]);

  const demoProjectKey = activeProjectKey || 'SANDBOX';
  const ideSpecs = buildIdeConnectSpecs(MCP_ENDPOINT);
  const activeIdeSpec = ideSpecs[selectedIde];
  const cursorRulesText = buildCursorRulesTemplate(MCP_ENDPOINT);
  const claudeMdText = buildClaudeMdTemplate(MCP_ENDPOINT);
  const starterPrompt = buildStarterPrompt(demoProjectKey, MCP_ENDPOINT);

  const isCustomSpaceDirty =
    showCustomSpace && spaceInput.trim().toUpperCase() !== activeProjectKey.toUpperCase();

  const selectTab = useCallback((nextTab: WorkspaceTab) => {
    setTab(nextTab);
  }, []);

  const dismissWelcomeStrip = useCallback(() => {
    setWelcomeDismissed(true);
    try {
      window.localStorage.setItem(WELCOME_DISMISSED_STORAGE_KEY, '1');
    } catch {
      // Ignore storage restrictions in sandboxed iframes
    }
  }, []);

  const requestCloseCustomSpace = useCallback(() => {
    if (isCustomSpaceDirty) {
      setConfirmDiscardSpace(true);
      return;
    }
    setConfirmDiscardSpace(false);
    setShowCustomSpace(false);
    setSpaceInput(activeProjectKey);
  }, [activeProjectKey, isCustomSpaceDirty]);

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
      setLastFailedAction('discover');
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
      setLastFailedAction('dashboard');
      setError(err instanceof Error ? err.message : 'Unable to load project dashboard.');
    } finally {
      setLoadingDash(false);
    }
  };

  const handleRunSandbox = useCallback(
    async (notify = true) => {
      setRunningSandbox(true);
      setError(null);
      try {
        const res = await invoke<SandboxSimulationResult>('runSandboxSimulation', {
          projectKey: demoProjectKey
        });
        sandboxRef.current = res;
        setSandbox(res);
        setActiveEpoch(1);
        if (notify) {
          pushToast('success', '4-Step Interactive Tour loaded in read-only sandbox.');
        }
      } catch (err) {
        setLastFailedAction('sandbox');
        setError(err instanceof Error ? err.message : 'Walkthrough simulation failed.');
      } finally {
        setRunningSandbox(false);
      }
    },
    [demoProjectKey, pushToast]
  );

  const openTourDrawer = useCallback(() => {
    setDrawerMode('tour');
    setShowOnboarding(true);
    if (!sandboxRef.current && !runningSandbox) {
      void handleRunSandbox(false);
    }
  }, [handleRunSandbox, runningSandbox]);

  const handleSwitchDrawerMode = useCallback(
    (nextMode: DrawerMode) => {
      setDrawerMode(nextMode);
      if (nextMode === 'tour' && !sandboxRef.current && !runningSandbox) {
        void handleRunSandbox(false);
      }
    },
    [handleRunSandbox, runningSandbox]
  );

  const handleSeedDemo = async () => {
    if (!activeProjectKey) return;
    setSeedingDemo(true);
    setError(null);
    try {
      const res = await invoke<ProjectDashboardData>('seedDemoProject', {
        projectKey: activeProjectKey
      });
      setDashboard(res);
      pushToast(
        'success',
        `Seeded demo issues (${activeProjectKey}-100, ${activeProjectKey}-101) to live Jira storage.`
      );
    } catch (err) {
      setLastFailedAction('seed');
      setError(err instanceof Error ? err.message : 'Unable to seed demo issues.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleResetDemo = async () => {
    if (!activeProjectKey) return;
    setResettingDemo(true);
    setError(null);
    try {
      const res = await invoke<ProjectDashboardData>('resetDemoProject', {
        projectKey: activeProjectKey
      });
      setDashboard(res);
      setConfirmResetDemo(false);
      pushToast('success', `Cleared demo issues (${activeProjectKey}-100, ${activeProjectKey}-101).`);
    } catch (err) {
      setLastFailedAction('reset');
      setError(err instanceof Error ? err.message : 'Unable to reset demo issues.');
    } finally {
      setResettingDemo(false);
    }
  };

  const handleRetryError = () => {
    if (lastFailedAction === 'discover') {
      void discoverProjects();
      return;
    }
    if (lastFailedAction === 'sandbox') {
      void handleRunSandbox();
      return;
    }
    if (lastFailedAction === 'seed') {
      void handleSeedDemo();
      return;
    }
    if (lastFailedAction === 'reset') {
      void handleResetDemo();
      return;
    }
    if (activeProjectKey) {
      void loadDashboard(activeProjectKey);
    } else {
      void discoverProjects();
    }
  };

  const copyText = async (key: string, label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardFallback(null);
      markCopied(key);
      pushToast('success', `${label} copied to clipboard.`);
    } catch {
      setClipboardFallback({ label, text });
      pushToast('warning', `${label} shown below (clipboard unavailable in iframe — select & copy).`);
    }
  };

  const handleIdeConnect = (ide: IdeTargetId) => {
    setSelectedIde(ide);
    setIdeInteracted(true);
    setOnboardingStep(2);
    const spec = ideSpecs[ide];
    if (spec.cliCommand) {
      void copyText(`ide-${ide}`, `${spec.label} CLI command`, spec.cliCommand);
    } else {
      void copyText(`ide-${ide}`, `${spec.configFileName} fallback config`, spec.configJson);
    }
  };

  const jumpToOnboardingStep = (step: 1 | 2 | 3) => {
    setOnboardingStep(step);
    const target =
      step === 1
        ? onboardingStep1Ref.current
        : step === 2
          ? onboardingStep2Ref.current
          : onboardingStep3Ref.current;
    target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleOpenAdminMcp = async () => {
    try {
      await openAdminMcpSettings((url) => router.open(url));
      pushToast(
        'info',
        'Opened Atlassian Admin (admin.atlassian.com) — enable syncmind-mcp-server under Apps → Sites → Connected apps.'
      );
    } catch {
      pushToast(
        'warning',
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

  // Global keyboard shortcuts (Esc, ArrowLeft/ArrowRight in tour drawer, / to search heatmap)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (confirmDiscardSpace) {
          e.preventDefault();
          setConfirmDiscardSpace(false);
          customSpaceInputRef.current?.focus();
          return;
        }
        if (showCustomSpace) {
          e.preventDefault();
          requestCloseCustomSpace();
          return;
        }
        if (confirmResetDemo) {
          e.preventDefault();
          setConfirmResetDemo(false);
          return;
        }
        if (showOnboarding) {
          e.preventDefault();
          setShowOnboarding(false);
          return;
        }
        return;
      }

      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (showOnboarding && drawerMode === 'tour' && sandbox) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setActiveEpoch((prev) => Math.max(1, prev - 1));
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setActiveEpoch((prev) => Math.min(sandbox.epochs.length, prev + 1));
          return;
        }
      }

      if (!showOnboarding && e.key === '/' && tab === 'health' && heatmapSearchRef.current) {
        e.preventDefault();
        heatmapSearchRef.current.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmDiscardSpace,
    confirmResetDemo,
    drawerMode,
    requestCloseCustomSpace,
    sandbox,
    showCustomSpace,
    showOnboarding,
    tab
  ]);

  const handleSwitchSpace = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = spaceInput.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (cleaned) {
      setActiveProjectKey(cleaned);
      setSpaceInput(cleaned);
      setConfirmDiscardSpace(false);
      setConfirmResetDemo(false);
      setShowCustomSpace(false);
    }
  };

  const handleKpiSelect = (filter: HeatmapFilter) => {
    if (tab === 'health' && heatmapFilter === filter && filter !== 'all') {
      setHeatmapFilter('all');
      setExplicitAllFilter(false);
      return;
    }
    if (filter === 'all') {
      setExplicitAllFilter((prev) => !(tab === 'health' && heatmapFilter === 'all' && prev));
    } else {
      setExplicitAllFilter(false);
    }
    setHeatmapFilter(filter);
    setHeatmapQuery('');
    setTab('health');
  };

  const currentEpoch: SandboxEpochSnapshot | undefined = sandbox?.epochs.find(
    (e) => e.epoch === activeEpoch
  );

  const liveIssues = dashboard?.issues ?? [];
  const previewIssues = liveIssues.length === 0 && sandbox ? sandbox.preview_issues : [];
  const heatmapIssues = liveIssues.length > 0 ? liveIssues : previewIssues;
  const isSandboxPreviewMode = liveIssues.length === 0 && previewIssues.length > 0;

  const heatmapCounts = useMemo(() => {
    let alerts = 0;
    let blocked = 0;
    let drift = 0;
    let pass = 0;
    let locked = 0;
    let deadEnds = 0;
    for (const iss of heatmapIssues) {
      if (iss.last_verdict === 'BLOCKED' || iss.last_verdict === 'DRIFT' || iss.reopen_count > 0) {
        alerts += 1;
      }
      if (iss.last_verdict === 'BLOCKED') blocked += 1;
      if (iss.last_verdict === 'DRIFT') drift += 1;
      if (iss.last_verdict === 'PASS') pass += 1;
      if (iss.lease_holder) locked += 1;
      if (iss.dead_end_count > 0) deadEnds += 1;
    }
    return {
      all: heatmapIssues.length,
      alerts,
      blocked,
      drift,
      pass,
      locked,
      deadEnds
    };
  }, [heatmapIssues]);

  const normalizedHeatmapQuery = heatmapQuery.trim().toLowerCase();
  const filteredHeatmapIssues = useMemo(
    () =>
      heatmapIssues.filter((iss) => {
        if (!matchesHeatmapFilter(iss, heatmapFilter)) return false;
        if (!normalizedHeatmapQuery) return true;
        return (
          iss.issue_key.toLowerCase().includes(normalizedHeatmapQuery) ||
          (iss.issue_summary || '').toLowerCase().includes(normalizedHeatmapQuery) ||
          (iss.issue_status || '').toLowerCase().includes(normalizedHeatmapQuery) ||
          (iss.lease_holder?.client || '').toLowerCase().includes(normalizedHeatmapQuery)
        );
      }),
    [heatmapIssues, heatmapFilter, normalizedHeatmapQuery]
  );

  const isHeatmapFiltered = heatmapFilter !== 'all' || normalizedHeatmapQuery.length > 0;

  const clarityBanner = getControlPlaneClarityBanner(
    dashboard?.stats,
    activeProjectKey,
    isSandboxPreviewMode
  );

  const handleHeatmapCardClick = async (
    issueKey: string,
    previewMode = isSandboxPreviewMode
  ) => {
    try {
      const outcome = await openHeatmapIssue(issueKey, previewMode, (loc) =>
        router.open(loc)
      );
      if (!outcome.navigated && outcome.notice) {
        pushToast('info', outcome.notice);
      }
    } catch {
      pushToast('error', `Unable to navigate directly to ${issueKey} from this view.`);
    }
  };

  if (loadingDash && !dashboard && !sandbox && !error) {
    return <LoadingSkeletonView variant="control-plane" />;
  }

  const isAnyActionBusy = loadingDash || runningSandbox || seedingDemo || resettingDemo;

  const totalIssuesCount = dashboard?.stats.total_issues ?? 0;
  const activeLeasesCount = dashboard?.stats.active_leases ?? 0;
  const totalDeadEndsCount = dashboard?.stats.total_dead_ends ?? 0;
  const totalReopensCount = dashboard?.stats.total_reopens ?? 0;
  const acAlertsCount = (dashboard?.stats.drift_or_blocked ?? 0) + totalReopensCount;

  const locksKpiTone = activeLeasesCount > 0 ? 'sm-kpi-tone-pass' : '';
  const deadEndsKpiTone = totalDeadEndsCount > 0 ? 'sm-kpi-tone-warn' : '';
  const alertsKpiTone =
    acAlertsCount > 0
      ? heatmapCounts.blocked === 0 && totalReopensCount === 0 && heatmapCounts.drift > 0
        ? 'sm-kpi-tone-warn'
        : 'sm-kpi-tone-danger'
      : totalIssuesCount > 0
        ? 'sm-kpi-tone-pass'
        : '';

  const isAllKpiActive = tab === 'health' && heatmapFilter === 'all' && explicitAllFilter;
  const isLockedKpiActive = tab === 'health' && heatmapFilter === 'locked';
  const isDeadEndsKpiActive = tab === 'health' && heatmapFilter === 'dead-ends';
  const isAlertsKpiActive = tab === 'health' && heatmapFilter === 'alerts';

  return (
    <div className="sm-shell">
      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      {/* Tier 1: Streamlined Header Bar (Space Switcher + Primary Actions) */}
      <header className="sm-zone">
        <div className="sm-header">
          <div className="sm-header-brand">
            <div className="sm-title-group">
              <SyncMindMark size={22} />
              <h2 className="sm-title">SyncMind Control Plane</h2>
              {isGlobalPage && (
                <div className="sm-space-switcher">
                  {accessibleProjects.length > 0 && (
                    <Tooltip content="Switch active Jira space to inspect live working memory and risk heatmap.">
                      <select
                        className="sm-select"
                        aria-label="Select Jira Space"
                        value={
                          accessibleProjects.some((p) => p.key === activeProjectKey)
                            ? activeProjectKey
                            : ''
                        }
                        onChange={(e) => {
                          if (!e.target.value) return;
                          setActiveProjectKey(e.target.value);
                          setSpaceInput(e.target.value);
                          setConfirmDiscardSpace(false);
                          setConfirmResetDemo(false);
                          setShowCustomSpace(false);
                        }}
                      >
                        {!accessibleProjects.some((p) => p.key === activeProjectKey) &&
                          activeProjectKey && (
                            <option value="">{activeProjectKey} (Custom)</option>
                          )}
                        {accessibleProjects.map((proj) => (
                          <option key={proj.key} value={proj.key}>
                            {proj.key} — {proj.name}
                          </option>
                        ))}
                      </select>
                    </Tooltip>
                  )}
                  <button
                    type="button"
                    className={`sm-btn sm-btn-compact ${showCustomSpace ? 'sm-ide-btn-active' : 'sm-btn-subtle'}`}
                    aria-expanded={showCustomSpace}
                    onClick={() => {
                      if (showCustomSpace) {
                        requestCloseCustomSpace();
                      } else {
                        setConfirmDiscardSpace(false);
                        setSpaceInput(activeProjectKey);
                        setShowCustomSpace(true);
                      }
                    }}
                  >
                    Custom...
                  </button>
                  {showCustomSpace && (
                    <form onSubmit={handleSwitchSpace} className="sm-space-custom-row">
                      <input
                        ref={customSpaceInputRef}
                        className="sm-input"
                        aria-label="Jira Space Key"
                        placeholder="Space Key"
                        value={spaceInput}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setSpaceInput(nextVal);
                          if (nextVal.trim().toUpperCase() === activeProjectKey.toUpperCase()) {
                            setConfirmDiscardSpace(false);
                          }
                        }}
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="sm-btn sm-btn-compact"
                        disabled={loadingDash || !spaceInput.trim()}
                      >
                        Load Space
                      </button>
                      <button
                        type="button"
                        className="sm-banner-close"
                        aria-label="Close custom space input"
                        onClick={requestCloseCustomSpace}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
            <p className="sm-subtitle">
              Shared Dead-End Memory · Live Spec-Change Guard · Verified Requirement Proofs
            </p>
          </div>

          <div className="sm-header-controls">
            <Tooltip
              content="1-click MCP setup for Cursor, Claude Code, Antigravity (agy), and VS Code."
              align="end"
            >
              <button
                type="button"
                data-testid="connect-ide-btn"
                className="sm-btn sm-btn-primary"
                onClick={() => {
                  if (!showOnboarding) {
                    setDrawerMode('connect');
                  }
                  setShowOnboarding((prev) => !prev);
                }}
              >
                <Plug size={13} strokeWidth={2} />
                {showOnboarding && drawerMode === 'connect'
                  ? 'Hide Setup Guide'
                  : 'Connect IDE / Agent'}
              </button>
            </Tooltip>

            <Tooltip content="30s Interactive Tour (Safe Sandbox — read-only)" align="end">
              <button
                type="button"
                data-testid="open-tour-btn"
                className="sm-btn sm-btn-subtle sm-btn-icon"
                aria-label="Take 30-second Safe Tour"
                onClick={openTourDrawer}
              >
                <HelpCircle size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            </Tooltip>

            <Tooltip
              content={
                loadingDash ? 'Refreshing space metrics…' : 'Reload live Jira space metrics'
              }
              align="end"
            >
              <button
                type="button"
                className="sm-btn sm-btn-subtle sm-btn-icon"
                aria-label="Refresh space metrics"
                disabled={loadingDash}
                onClick={() =>
                  activeProjectKey ? void loadDashboard(activeProjectKey) : void discoverProjects()
                }
              >
                <RefreshCw
                  size={14}
                  strokeWidth={2}
                  className={loadingDash ? 'sm-spin' : undefined}
                  aria-hidden="true"
                />
              </button>
            </Tooltip>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {!welcomeDismissed && !error && (
            <motion.div
              key="welcome-strip"
              data-testid="welcome-strip"
              className="sm-welcome-strip"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING_SOFT}
            >
              <div className="sm-welcome-strip-text">
                <span className="sm-status-dot sm-status-dot-brand" aria-hidden="true" />
                <span>
                  First time on <strong>{activeProjectKey || 'SyncMind'}</strong>? Take a{' '}
                  <strong>30-second read-only tour</strong> to see how SyncMind works without
                  touching team tickets.
                </span>
              </div>
              <div className="sm-welcome-strip-actions">
                <button
                  type="button"
                  data-testid="welcome-start-tour-btn"
                  className="sm-btn sm-btn-compact"
                  onClick={openTourDrawer}
                >
                  <Play size={11} strokeWidth={2.2} aria-hidden="true" />
                  Start 30s Tour
                </button>
                <button
                  type="button"
                  data-testid="welcome-dismiss-btn"
                  className="sm-banner-close"
                  aria-label="Dismiss welcome tip"
                  title="Dismiss welcome tip"
                  onClick={dismissWelcomeStrip}
                >
                  <X size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {confirmDiscardSpace && showCustomSpace && (
            <InlineConfirmBar
              key="confirm-discard-space"
              tone="warning"
              testId="confirm-discard-space"
              message="You have an unapplied space key — Discard or Keep Editing?"
              confirmLabel="Discard"
              cancelLabel="Keep Editing"
              onConfirm={() => {
                setConfirmDiscardSpace(false);
                setShowCustomSpace(false);
                setSpaceInput(activeProjectKey);
              }}
              onCancel={() => {
                setConfirmDiscardSpace(false);
                customSpaceInputRef.current?.focus();
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="cp-err"
              role="alert"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING_SOFT}
              className="sm-error-card"
            >
              <div className="sm-error-card-head">
                <XCircle size={16} aria-hidden="true" />
                <span>Action could not be completed</span>
              </div>
              <div>{error}</div>
              <div className="sm-error-card-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn-compact sm-btn-primary"
                  disabled={isAnyActionBusy}
                  onClick={handleRetryError}
                >
                  <RefreshCw
                    size={12}
                    className={isAnyActionBusy ? 'sm-spin' : undefined}
                    aria-hidden="true"
                  />
                  Retry
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn-compact"
                  onClick={() => setError(null)}
                >
                  Dismiss
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {discoveryDone && !activeProjectKey && accessibleProjects.length === 0 && !error && (
          <div className="sm-card sm-card-white sm-mb-12">
            <div className="sm-card-title">
              <span>Welcome to SyncMind Control Plane</span>
              <StatusPill tone="brand">Cold-Start Ready</StatusPill>
            </div>
            <div className="sm-composer-bar">
              <p className="sm-subtitle" style={{ margin: 0 }}>
                No Jira spaces found yet — take the 30-second Safe Tour or create a Space.
              </p>
              <button
                type="button"
                className="sm-btn sm-btn-compact"
                onClick={openTourDrawer}
              >
                <Play size={12} aria-hidden="true" />
                Start 30s Safe Tour
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Tier 2: At-a-Glance Health Strip (Status Banner + 4 Tactile KPI Tiles) */}
      <section className="sm-zone" aria-label="At-a-Glance Health">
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
            <CheckCircle2 size={15} className="sm-banner-icon" aria-hidden="true" />
          ) : clarityBanner.tone === 'drift' ? (
            <AlertTriangle size={15} className="sm-banner-icon" aria-hidden="true" />
          ) : (
            <Info size={15} className="sm-banner-icon" aria-hidden="true" />
          )}
          <div className="sm-banner-body">
            <strong>{clarityBanner.headline}</strong>
            {clarityBanner.detail && <div className="sm-subtitle">{clarityBanner.detail}</div>}
          </div>
        </div>

        <div className="sm-kpi-ribbon">
          <button
            type="button"
            className={`sm-kpi-cell-btn ${isAllKpiActive ? 'sm-kpi-cell-active' : ''}`}
            aria-pressed={isAllKpiActive}
            title="View all tracked tickets in Project Risk Heatmap"
            onClick={() => handleKpiSelect('all')}
          >
            <div className="sm-kpi-head">
              <span className="sm-kpi-label">
                <span className="sm-status-dot sm-status-dot-brand" aria-hidden="true" />
                <span>Tracked Tickets</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {isAllKpiActive && <span className="sm-kpi-filter-tag">Filtering</span>}
                <Database size={13} aria-hidden="true" />
              </span>
            </div>
            <div className="sm-kpi-value">{totalIssuesCount}</div>
            <div className="sm-meta-text">
              {activeProjectKey ? `Space ${activeProjectKey}` : 'Interactive Demo'}
              {isSandboxPreviewMode ? ` (+${previewIssues.length} preview)` : ''}
            </div>
          </button>

          <button
            type="button"
            className={`sm-kpi-cell-btn ${locksKpiTone} ${
              isLockedKpiActive ? 'sm-kpi-cell-active' : ''
            }`.trim()}
            aria-pressed={isLockedKpiActive}
            title={
              isLockedKpiActive
                ? 'Click again to clear active lock filter'
                : 'Filter Project Risk Heatmap to tickets with active agent locks'
            }
            onClick={() => handleKpiSelect('locked')}
          >
            <div className="sm-kpi-head">
              <span className="sm-kpi-label">
                <span
                  className={`sm-status-dot ${
                    activeLeasesCount > 0 ? 'sm-status-dot-live' : 'sm-status-dot-idle'
                  }`}
                  aria-hidden="true"
                />
                <span data-testid="clarity-lock-heading">Who Is Working Now</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {isLockedKpiActive && <span className="sm-kpi-filter-tag">Filtering</span>}
                <Lock size={13} aria-hidden="true" />
              </span>
            </div>
            <div className="sm-kpi-value">{activeLeasesCount}</div>
            <div className="sm-meta-text">Active agent locks preventing overwrites</div>
          </button>

          <button
            type="button"
            className={`sm-kpi-cell-btn ${deadEndsKpiTone} ${
              isDeadEndsKpiActive ? 'sm-kpi-cell-active' : ''
            }`.trim()}
            aria-pressed={isDeadEndsKpiActive}
            title={
              isDeadEndsKpiActive
                ? 'Click again to clear dead-ends filter'
                : 'Filter Project Risk Heatmap to tickets with saved dead-ends'
            }
            onClick={() => handleKpiSelect('dead-ends')}
          >
            <div className="sm-kpi-head">
              <span className="sm-kpi-label">
                <span
                  className={`sm-status-dot ${
                    totalDeadEndsCount > 0 ? 'sm-status-dot-warn' : 'sm-status-dot-idle'
                  }`}
                  aria-hidden="true"
                />
                <span data-testid="clarity-dead-ends-heading">Known Dead-Ends to Avoid</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {isDeadEndsKpiActive && <span className="sm-kpi-filter-tag">Filtering</span>}
                <Ban size={13} aria-hidden="true" />
              </span>
            </div>
            <div className="sm-kpi-value">{totalDeadEndsCount}</div>
            <div className="sm-meta-text">Failed paths permanently blocked from retry</div>
          </button>

          <button
            type="button"
            className={`sm-kpi-cell-btn ${alertsKpiTone} ${
              isAlertsKpiActive ? 'sm-kpi-cell-active' : ''
            }`.trim()}
            aria-pressed={isAlertsKpiActive}
            title={
              isAlertsKpiActive
                ? 'Click again to clear alerts filter'
                : 'Filter Project Risk Heatmap to tickets with spec alerts, blockers, or reopens'
            }
            onClick={() => handleKpiSelect('alerts')}
          >
            <div className="sm-kpi-head">
              <span className="sm-kpi-label">
                <span
                  className={`sm-status-dot ${
                    acAlertsCount > 0
                      ? alertsKpiTone === 'sm-kpi-tone-warn'
                        ? 'sm-status-dot-warn'
                        : 'sm-status-dot-danger'
                      : totalIssuesCount > 0
                        ? 'sm-status-dot-live'
                        : 'sm-status-dot-idle'
                  }`}
                  aria-hidden="true"
                />
                <span data-testid="clarity-checklist-heading">Acceptance Criteria Alerts</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {isAlertsKpiActive && <span className="sm-kpi-filter-tag">Filtering</span>}
                <ShieldAlert size={13} aria-hidden="true" />
              </span>
            </div>
            <div className="sm-kpi-value">{acAlertsCount}</div>
            <div className="sm-meta-text">Spec changes, blockers &amp; reopen reviews</div>
          </button>
        </div>
      </section>

      {/* Tier 3: Primary Workspace (Tactile Segmented Control) */}
      <section className="sm-zone" aria-label="Workspace">
        <div className="sm-tabs-sticky-wrap">
          <div className="sm-tabs" role="tablist" aria-label="Workspace views">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'health'}
              className={`sm-tab ${tab === 'health' ? 'sm-tab-active' : ''}`}
              onClick={() => selectTab('health')}
            >
              {tab === 'health' && (
                <motion.span
                  layoutId="sm-cp-tab-indicator"
                  className="sm-tab-indicator"
                  transition={SPRING_TACTILE}
                />
              )}
              <LayoutGrid size={13} aria-hidden="true" />
              <span>Project Risk Heatmap</span>
              <span
                className={`sm-tab-count ${heatmapCounts.alerts > 0 ? 'sm-tab-count-alert' : ''}`}
              >
                {heatmapIssues.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'graph'}
              className={`sm-tab ${tab === 'graph' ? 'sm-tab-active' : ''}`}
              onClick={() => selectTab('graph')}
            >
              {tab === 'graph' && (
                <motion.span
                  layoutId="sm-cp-tab-indicator"
                  className="sm-tab-indicator"
                  transition={SPRING_TACTILE}
                />
              )}
              <GitBranch size={13} aria-hidden="true" />
              <span>Linked Tickets Map</span>
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {tab === 'health' && (
            <motion.div
              key="tab-health"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING_SOFT}
              className="sm-card sm-card-white"
            >
              <div className="sm-card-title">
                <div className="sm-title-group">
                  <span className="sm-section-title">
                    <LayoutGrid size={14} aria-hidden="true" /> Project Risk Heatmap
                  </span>
                  {isSandboxPreviewMode && <StatusPill tone="purple">Demo Preview</StatusPill>}
                  <span className="sm-meta-text">
                    {isHeatmapFiltered
                      ? `Showing ${filteredHeatmapIssues.length} of ${heatmapIssues.length} ticket(s)`
                      : `${heatmapIssues.length} ticket(s)`}
                  </span>
                </div>
              </div>

              {heatmapIssues.length > 0 && (
                <div className="sm-filter-bar">
                  <div className="sm-search-input-wrap">
                    <Search size={13} aria-hidden="true" />
                    <input
                      ref={heatmapSearchRef}
                      type="search"
                      className="sm-search-input"
                      aria-label="Filter tickets by key or summary"
                      placeholder="Filter by key or summary..."
                      value={heatmapQuery}
                      onChange={(e) => setHeatmapQuery(e.target.value)}
                    />
                    {!heatmapQuery && <Keycap className="sm-search-kbd">/</Keycap>}
                  </div>

                  <div
                    className="sm-filter-chips"
                    role="group"
                    aria-label="Filter tickets by status"
                  >
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'all' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'all'}
                      onClick={() => {
                        setHeatmapFilter('all');
                        setExplicitAllFilter(false);
                      }}
                    >
                      All ({heatmapCounts.all})
                    </button>
                    {heatmapFilter === 'alerts' && (
                      <button
                        type="button"
                        className="sm-chip sm-chip-active"
                        aria-pressed
                        onClick={() => {
                          setHeatmapFilter('all');
                          setExplicitAllFilter(false);
                        }}
                      >
                        Alerts ({heatmapCounts.alerts})
                      </button>
                    )}
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'blocked' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'blocked'}
                      onClick={() => {
                        setHeatmapFilter('blocked');
                        setExplicitAllFilter(false);
                      }}
                    >
                      Action Needed ({heatmapCounts.blocked})
                    </button>
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'drift' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'drift'}
                      onClick={() => {
                        setHeatmapFilter('drift');
                        setExplicitAllFilter(false);
                      }}
                    >
                      Spec Changed ({heatmapCounts.drift})
                    </button>
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'pass' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'pass'}
                      onClick={() => {
                        setHeatmapFilter('pass');
                        setExplicitAllFilter(false);
                      }}
                    >
                      Verified ({heatmapCounts.pass})
                    </button>
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'locked' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'locked'}
                      onClick={() => {
                        setHeatmapFilter('locked');
                        setExplicitAllFilter(false);
                      }}
                    >
                      Active Lock ({heatmapCounts.locked})
                    </button>
                    <button
                      type="button"
                      className={`sm-chip ${heatmapFilter === 'dead-ends' ? 'sm-chip-active' : ''}`}
                      aria-pressed={heatmapFilter === 'dead-ends'}
                      onClick={() => {
                        setHeatmapFilter('dead-ends');
                        setExplicitAllFilter(false);
                      }}
                    >
                      Has Dead-Ends ({heatmapCounts.deadEnds})
                    </button>
                  </div>
                </div>
              )}

              {heatmapIssues.length === 0 ? (
                <div
                  className="sm-empty-state"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
                >
                  <div>
                    {activeProjectKey ? (
                      <span>
                        No Jira tickets tracked in space <strong>{activeProjectKey}</strong> yet.
                        Take the 30-second Safe Tour or seed sample tickets to populate this space.
                      </span>
                    ) : (
                      <span>
                        No Jira spaces found yet — take the 30-second Safe Tour or create a Space.
                      </span>
                    )}
                  </div>
                  <div className="sm-actions">
                    <button
                      type="button"
                      className="sm-btn sm-btn-compact"
                      onClick={openTourDrawer}
                    >
                      <Play size={12} aria-hidden="true" />
                      Start 30s Safe Tour
                    </button>
                    {activeProjectKey && (
                      <button
                        type="button"
                        className="sm-btn sm-btn-compact"
                        disabled={seedingDemo || resettingDemo}
                        onClick={handleSeedDemo}
                      >
                        {seedingDemo && (
                          <Loader2 size={12} className="sm-spin" aria-hidden="true" />
                        )}
                        {seedingDemo ? 'Seeding…' : 'Seed Sample Tickets'}
                      </button>
                    )}
                  </div>
                </div>
              ) : filteredHeatmapIssues.length === 0 ? (
                <div
                  className="sm-empty-state"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <span>
                    No tickets match the current filter
                    {heatmapQuery.trim() ? ` "${heatmapQuery.trim()}"` : ''}.
                  </span>
                  <button
                    type="button"
                    className="sm-btn sm-btn-compact"
                    onClick={() => {
                      setHeatmapFilter('all');
                      setExplicitAllFilter(false);
                      setHeatmapQuery('');
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <div className="sm-heatmap-grid">
                  {filteredHeatmapIssues.map((iss) => (
                    <button
                      key={iss.issue_key}
                      type="button"
                      data-testid={`heatmap-card-${iss.issue_key}`}
                      className={heatClass(iss.last_verdict, iss.reopen_count, iss.dead_end_count)}
                      onClick={() => void handleHeatmapCardClick(iss.issue_key)}
                    >
                      <div className="sm-composer-bar">
                        <div className="sm-title-group">
                          <span className="sm-key-badge">{iss.issue_key}</span>
                          <StatusPill tone={verdictTone(iss.last_verdict)}>
                            {getPlainVerdictLabel(iss.last_verdict)}
                          </StatusPill>
                        </div>
                        {!isSandboxPreviewMode ? (
                          <span
                            className="sm-meta-text"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                          >
                            Open
                            <span className="sm-open-arrow">
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </span>
                          </span>
                        ) : (
                          <span className="sm-meta-text">Preview</span>
                        )}
                      </div>
                      <div className="sm-subtitle">{iss.issue_summary || iss.issue_status}</div>
                      <div className="sm-heat-footer">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
            </motion.div>
          )}

          {tab === 'graph' && (
            <motion.div
              key="tab-graph"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING_SOFT}
              className="sm-card sm-card-white"
            >
              <div className="sm-card-title">
                <div className="sm-title-group">
                  <span className="sm-section-title">
                    <GitBranch size={14} aria-hidden="true" /> Linked Tickets Map
                  </span>
                  {isSandboxPreviewMode && <StatusPill tone="purple">Demo Preview</StatusPill>}
                </div>
                <span className="sm-key-badge">{demoProjectKey}</span>
              </div>
              <BlastRadiusSvg
                centerKey={
                  isSandboxPreviewMode
                    ? (currentEpoch?.state.issue_key ?? demoProjectKey)
                    : demoProjectKey
                }
                centerLabel={
                  isSandboxPreviewMode
                    ? (currentEpoch?.state.issue_summary ?? 'Sandbox Preview')
                    : activeProjectKey
                      ? `Space ${activeProjectKey}`
                      : 'Sandbox Preview'
                }
                verdict={
                  isSandboxPreviewMode
                    ? (currentEpoch?.verdict ?? `${heatmapIssues.length} TICKETS`)
                    : `${heatmapIssues.length} TICKETS`
                }
                projectIssues={heatmapIssues}
                neighbors={isSandboxPreviewMode ? currentEpoch?.state.neighbors : undefined}
                collisions={isSandboxPreviewMode ? currentEpoch?.collisions : undefined}
                onOpenIssue={(issueKey) => void handleHeatmapCardClick(issueKey)}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <footer className="sm-page-footer-meta">
        <Tooltip content="Runs deterministically on Atlassian Forge with zero third-party LLM egress.">
          <StatusPill tone="pass">Runs on Atlassian</StatusPill>
        </Tooltip>
        <span>
          {activeProjectKey ? `Space ${activeProjectKey}` : 'Interactive Demo'}
          {isSandboxPreviewMode ? ' · Demo Preview' : ''} · Deterministic Forge KVS · Zero LLM
          Egress
        </span>
      </footer>

      {/* Unified Get Started Slide-Over Drawer (Connect IDE + 4-Step Interactive Tour) */}
      {showOnboarding && (
        <SlideOverDrawer
          open
          title={
            drawerMode === 'connect' ? (
              <>
                <Plug size={16} aria-hidden="true" />
                Connect IDE / Agent (Forge MCP)
              </>
            ) : (
              <>
                <Play size={16} aria-hidden="true" />
                4-Step Interactive Tour
              </>
            )
          }
          subtitle={
            drawerMode === 'connect'
              ? '3-step setup for Cursor, Claude Code, Antigravity (agy), and VS Code.'
              : '30-second cross-agent walkthrough in an isolated read-only sandbox.'
          }
          headerActions={
            drawerMode === 'connect' ? (
              <Tooltip
                content="Copy a ready-to-paste prompt that teaches any agent the 5-step SyncMind loop."
                align="end"
              >
                <button
                  type="button"
                  className={`sm-btn sm-btn-compact ${
                    copiedKey === 'starter-prompt' ? 'sm-btn-copied' : 'sm-btn-primary'
                  }`.trim()}
                  onClick={() =>
                    void copyText('starter-prompt', 'IDE MCP Starter Prompt', starterPrompt)
                  }
                >
                  {copiedKey === 'starter-prompt' ? (
                    <motion.span
                      key="starter-check"
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={SPRING_TACTILE}
                      style={{ display: 'inline-flex', alignItems: 'center' }}
                    >
                      <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                    </motion.span>
                  ) : (
                    <Copy size={12} aria-hidden="true" />
                  )}
                  {copiedKey === 'starter-prompt' ? 'Copied Prompt' : 'Copy Starter Prompt'}
                </button>
              </Tooltip>
            ) : undefined
          }
          onClose={() => {
            setConfirmResetDemo(false);
            setShowOnboarding(false);
          }}
          width={680}
        >
          <div ref={drawerContentRef} data-testid="onboarding-panel" className="sm-col-stack">
            <div className="sm-drawer-mode-bar" role="tablist" aria-label="Get started modes">
              <button
                type="button"
                role="tab"
                data-testid="drawer-mode-connect"
                aria-selected={drawerMode === 'connect'}
                className={`sm-drawer-mode-btn ${
                  drawerMode === 'connect' ? 'sm-drawer-mode-btn-active' : ''
                }`}
                onClick={() => handleSwitchDrawerMode('connect')}
              >
                {drawerMode === 'connect' && (
                  <motion.span
                    layoutId="sm-drawer-mode-pill"
                    className="sm-tab-indicator"
                    transition={SPRING_TACTILE}
                  />
                )}
                <Plug size={13} aria-hidden="true" />
                Connect Your IDE (3 Steps)
              </button>
              <button
                type="button"
                role="tab"
                data-testid="drawer-mode-tour"
                aria-selected={drawerMode === 'tour'}
                className={`sm-drawer-mode-btn ${
                  drawerMode === 'tour' ? 'sm-drawer-mode-btn-active' : ''
                }`}
                onClick={() => handleSwitchDrawerMode('tour')}
              >
                {drawerMode === 'tour' && (
                  <motion.span
                    layoutId="sm-drawer-mode-pill"
                    className="sm-tab-indicator"
                    transition={SPRING_TACTILE}
                  />
                )}
                <Play size={13} aria-hidden="true" />
                4-Step Interactive Tour
              </button>
            </div>

            {drawerMode === 'connect' ? (
              <div className="sm-col-stack">
                <nav
                  className="sm-stepper"
                  aria-label="IDE setup steps"
                  style={{ marginBottom: 0 }}
                >
                  <button
                    type="button"
                    className={`sm-stepper-step ${
                      ideInteracted
                        ? 'sm-stepper-step-done'
                        : onboardingStep === 1
                          ? 'sm-stepper-step-active'
                          : ''
                    }`}
                    aria-current={onboardingStep === 1 ? 'step' : undefined}
                    onClick={() => jumpToOnboardingStep(1)}
                  >
                    <span className="sm-step-num">
                      {ideInteracted ? <Check size={11} aria-hidden="true" /> : '1'}
                    </span>
                    <span>Choose IDE</span>
                  </button>
                  <button
                    type="button"
                    className={`sm-stepper-step ${
                      mcpInteracted
                        ? 'sm-stepper-step-done'
                        : onboardingStep === 2
                          ? 'sm-stepper-step-active'
                          : ''
                    }`}
                    aria-current={onboardingStep === 2 ? 'step' : undefined}
                    onClick={() => jumpToOnboardingStep(2)}
                  >
                    <span className="sm-step-num">
                      {mcpInteracted ? <Check size={11} aria-hidden="true" /> : '2'}
                    </span>
                    <span>Connect MCP</span>
                  </button>
                  <button
                    type="button"
                    className={`sm-stepper-step ${
                      rulesCopied
                        ? 'sm-stepper-step-done'
                        : onboardingStep === 3
                          ? 'sm-stepper-step-active'
                          : ''
                    }`}
                    aria-current={onboardingStep === 3 ? 'step' : undefined}
                    onClick={() => jumpToOnboardingStep(3)}
                  >
                    <span className="sm-step-num">
                      {rulesCopied ? <Check size={11} aria-hidden="true" /> : '3'}
                    </span>
                    <span>Copy Agent Rules</span>
                  </button>
                </nav>

                <div ref={onboardingStep1Ref}>
                  <div className="sm-card-title">
                    <span className="sm-section-title">
                      <span className="sm-onb-step-num">1</span> Choose IDE
                    </span>
                    <span className="sm-meta-text">
                      Selected: <strong>{activeIdeSpec.label}</strong>
                    </span>
                  </div>

                  <div className="sm-ide-grid">
                    <Tooltip
                      content="Launches Cursor's native MCP install deep-link and copies .cursor/mcp.json as backup."
                      align="start"
                    >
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

                    <Tooltip
                      content="Launches VS Code's native vscode:mcp/install handler and displays .vscode/mcp.json."
                      align="end"
                    >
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
                </div>

                <div ref={onboardingStep2Ref} className="sm-card-sunken">
                  <div className="sm-card-title">
                    <span className="sm-section-title">
                      <span className="sm-onb-step-num">2</span>
                      <FileCode2 size={14} /> Connect MCP — {activeIdeSpec.label} (
                      {activeIdeSpec.configFileName})
                    </span>
                    <div className="sm-actions">
                      {activeIdeSpec.cliCommand && (
                        <button
                          type="button"
                          className={`sm-btn sm-btn-compact ${
                            copiedKey === 'fallback-cli' ? 'sm-btn-copied' : ''
                          }`.trim()}
                          onClick={() => {
                            setMcpInteracted(true);
                            setOnboardingStep(3);
                            void copyText(
                              'fallback-cli',
                              `${activeIdeSpec.label} CLI`,
                              activeIdeSpec.cliCommand!
                            );
                          }}
                        >
                          {copiedKey === 'fallback-cli' ? (
                            <motion.span
                              key="cli-check"
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={SPRING_TACTILE}
                              style={{ display: 'inline-flex', alignItems: 'center' }}
                            >
                              <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                            </motion.span>
                          ) : (
                            <Copy size={12} aria-hidden="true" />
                          )}
                          {copiedKey === 'fallback-cli' ? 'Copied CLI' : 'Copy CLI Command'}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`sm-btn sm-btn-compact ${
                          copiedKey === 'fallback-json' ? 'sm-btn-copied' : ''
                        }`.trim()}
                        onClick={() => {
                          setMcpInteracted(true);
                          setOnboardingStep(3);
                          void copyText(
                            'fallback-json',
                            activeIdeSpec.configFileName,
                            activeIdeSpec.configJson
                          );
                        }}
                      >
                        {copiedKey === 'fallback-json' ? (
                          <motion.span
                            key="json-check"
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={SPRING_TACTILE}
                            style={{ display: 'inline-flex', alignItems: 'center' }}
                          >
                            <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                          </motion.span>
                        ) : (
                          <Copy size={12} aria-hidden="true" />
                        )}
                        {copiedKey === 'fallback-json'
                          ? 'Copied JSON'
                          : `Copy ${activeIdeSpec.configFileName}`}
                      </button>
                    </div>
                  </div>
                  <div className="sm-composer-bar sm-m0-mb8">
                    <p className="sm-meta-text" style={{ margin: 0 }}>
                      Enable <code>syncmind-mcp-server</code> once in{' '}
                      <code>admin.atlassian.com</code> (
                      <strong>Apps → Sites → [Your Site] → Connected apps</strong>).
                    </p>
                    <Tooltip
                      content="Opens admin.atlassian.com in a new tab so you can enable SyncMind MCP tools once."
                      align="end"
                    >
                      <button
                        type="button"
                        data-testid="admin-mcp-shortcut"
                        className="sm-btn sm-btn-compact"
                        onClick={() => {
                          setMcpInteracted(true);
                          setOnboardingStep(3);
                          void handleOpenAdminMcp();
                        }}
                      >
                        <ExternalLink size={12} /> Open Atlassian Admin MCP Settings
                      </button>
                    </Tooltip>
                  </div>
                  <p className="sm-meta-text sm-m0-mb8">
                    Forge MCP Server Endpoint: <code>{MCP_ENDPOINT}</code>
                  </p>
                  {activeIdeSpec.cliCommand && (
                    <pre className="sm-code sm-m0-mb8">{activeIdeSpec.cliCommand}</pre>
                  )}
                  <pre className="sm-code">{activeIdeSpec.configJson}</pre>
                </div>

                <div ref={onboardingStep3Ref} className="sm-card-sunken">
                  <div className="sm-composer-bar">
                    <div>
                      <span className="sm-section-title">
                        <span className="sm-onb-step-num">3</span> Copy Agent Rules
                      </span>
                      <div className="sm-subtitle">
                        Teaches your IDE agent to run preflight, claim locks, save dead-ends, and
                        submit AC proofs automatically.
                      </div>
                    </div>
                    <div className="sm-actions">
                      <Tooltip content="Copy the mandatory 5-step SyncMind protocol formatted for Cursor (.cursorrules).">
                        <button
                          type="button"
                          data-testid="copy-rules-cursorrules"
                          className={`sm-btn sm-btn-compact ${
                            copiedKey === 'rules-cursor' ? 'sm-btn-copied' : ''
                          }`.trim()}
                          onClick={() => {
                            setRulesCopied(true);
                            setOnboardingStep(3);
                            void copyText('rules-cursor', '.cursorrules template', cursorRulesText);
                          }}
                        >
                          {copiedKey === 'rules-cursor' ? (
                            <motion.span
                              key="cr-check"
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={SPRING_TACTILE}
                              style={{ display: 'inline-flex', alignItems: 'center' }}
                            >
                              <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                            </motion.span>
                          ) : (
                            <Copy size={12} aria-hidden="true" />
                          )}
                          {copiedKey === 'rules-cursor'
                            ? 'Copied .cursorrules'
                            : 'Copy .cursorrules'}
                        </button>
                      </Tooltip>
                      <Tooltip
                        content="Copy the mandatory 5-step SyncMind protocol formatted for Claude Code (CLAUDE.md)."
                        align="end"
                      >
                        <button
                          type="button"
                          data-testid="copy-rules-claudemd"
                          className={`sm-btn sm-btn-compact ${
                            copiedKey === 'rules-claude' ? 'sm-btn-copied' : ''
                          }`.trim()}
                          onClick={() => {
                            setRulesCopied(true);
                            setOnboardingStep(3);
                            void copyText('rules-claude', 'CLAUDE.md template', claudeMdText);
                          }}
                        >
                          {copiedKey === 'rules-claude' ? (
                            <motion.span
                              key="cm-check"
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={SPRING_TACTILE}
                              style={{ display: 'inline-flex', alignItems: 'center' }}
                            >
                              <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                            </motion.span>
                          ) : (
                            <Copy size={12} aria-hidden="true" />
                          )}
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
              </div>
            ) : (
              <div className="sm-col-stack">
                <div className="sm-composer-bar">
                  <div className="sm-title-group" style={{ flexWrap: 'wrap' }}>
                    <span className="sm-sandbox-safety-pill">
                      <ShieldCheck size={12} aria-hidden="true" />
                      Safe Sandbox · Read-Only
                    </span>
                    <span className="sm-meta-text">
                      Simulated tickets only — never modifies your team&apos;s live space.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="sm-btn sm-btn-compact"
                    disabled={runningSandbox}
                    onClick={() => void handleRunSandbox(true)}
                  >
                    {runningSandbox ? (
                      <Loader2 size={12} className="sm-spin" aria-hidden="true" />
                    ) : sandbox ? (
                      <RotateCcw size={12} aria-hidden="true" />
                    ) : (
                      <Play size={12} aria-hidden="true" />
                    )}
                    {runningSandbox
                      ? 'Loading…'
                      : sandbox
                        ? 'Restart Tour'
                        : 'Run 4-Step Demo'}
                  </button>
                </div>

                {runningSandbox && !sandbox ? (
                  <div className="sm-empty-state">
                    <Loader2 size={15} className="sm-spin" aria-hidden="true" />
                    <span>Loading 4-step interactive walkthrough in safe sandbox…</span>
                  </div>
                ) : !sandbox ? (
                  <div className="sm-col-stack">
                    <div className="sm-demo-grid-2x2">
                      <div className="sm-demo-step-card">
                        <div className="sm-demo-step-head">
                          <span className="sm-demo-step-badge">1</span>
                          <strong>Shared Dead-End Memory &amp; Redaction</strong>
                        </div>
                        <div className="sm-subtitle">
                          Cursor hits a failing Redis approach (saved permanently so nobody repeats
                          it) while an accidental secret token is scrubbed before storage.
                        </div>
                      </div>
                      <div className="sm-demo-step-card">
                        <div className="sm-demo-step-head">
                          <span className="sm-demo-step-badge">2</span>
                          <strong>Conflict Guard &amp; Handoff</strong>
                        </div>
                        <div className="sm-subtitle">
                          Claude Code is blocked from overwriting Cursor&apos;s active lock,
                          inherits the dead-end guardrail, and detects a sibling conflict on{' '}
                          <code>{demoProjectKey}-100</code>.
                        </div>
                      </div>
                      <div className="sm-demo-step-card">
                        <div className="sm-demo-step-head">
                          <span className="sm-demo-step-badge">3</span>
                          <strong>Mid-Flight Spec Guard &amp; Audit Proof</strong>
                        </div>
                        <div className="sm-subtitle">
                          PM adds a new requirement and updates the linked Confluence spec
                          mid-coding → stale assumptions are flagged → updated tests reach 100%
                          verified.
                        </div>
                      </div>
                      <div className="sm-demo-step-card">
                        <div className="sm-demo-step-head">
                          <span className="sm-demo-step-badge">4</span>
                          <strong>Reopen Root-Cause Review</strong>
                        </div>
                        <div className="sm-subtitle">
                          When the ticket reopens, SyncMind attributes causes across Spec Changes,
                          Agent Handoffs, and Proof Gaps.
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="sm-col-stack">
                    <div
                      className="sm-drawer-tour-steps"
                      role="tablist"
                      aria-label="Interactive tour steps"
                    >
                      {sandbox.epochs.map((ep) => (
                        <button
                          key={ep.epoch}
                          type="button"
                          role="tab"
                          aria-selected={activeEpoch === ep.epoch}
                          className={`sm-drawer-tour-step ${
                            activeEpoch === ep.epoch ? 'sm-drawer-tour-step-active' : ''
                          }`}
                          onClick={() => setActiveEpoch(ep.epoch)}
                        >
                          <div className="sm-composer-bar">
                            <strong>Step {ep.epoch}</strong>
                            <StatusPill tone={verdictTone(ep.verdict)}>
                              {getPlainVerdictLabel(ep.verdict)}
                            </StatusPill>
                          </div>
                          <div className="sm-subtitle">
                            {ep.title.replace(/^Epoch \d+ — /, '')}
                          </div>
                        </button>
                      ))}
                    </div>

                    <AnimatePresence mode="wait" initial={false}>
                      {currentEpoch && (
                        <motion.div
                          key={`tour-epoch-${currentEpoch.epoch}`}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={SPRING_SOFT}
                          className="sm-col-stack"
                        >
                          <div className="sm-card-sunken">
                            <div className="sm-card-title" style={{ flexWrap: 'wrap', gap: 8 }}>
                              <div>
                                <h3 className="sm-title" style={{ margin: 0 }}>
                                  {currentEpoch.title.replace(/^Epoch /, 'Step ')}
                                </h3>
                                <p className="sm-subtitle" style={{ margin: '3px 0 0' }}>
                                  {currentEpoch.subtitle} ·{' '}
                                  <span
                                    className="sm-meta-text"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                  >
                                    Use <Keycap>←</Keycap> <Keycap>→</Keycap> keys
                                  </span>
                                </p>
                              </div>
                              <div className="sm-actions">
                                <StatusPill tone="blocked">
                                  Dead-Ends: {currentEpoch.dead_end_count}
                                </StatusPill>
                                <StatusPill tone="purple">
                                  Secrets Scrubbed: {currentEpoch.redaction_count}
                                </StatusPill>
                                <StatusPill tone={verdictTone(currentEpoch.verdict)}>
                                  {getPlainVerdictLabel(currentEpoch.verdict)} (
                                  {currentEpoch.coverage_score}%)
                                </StatusPill>
                              </div>
                            </div>

                            {currentEpoch.collisions.length > 0 && (
                              <div className="sm-banner sm-banner-error sm-m0-mb8">
                                <ShieldAlert size={15} className="sm-banner-icon" />
                                <span>
                                  <strong>Sibling Ticket Conflict Detected:</strong>{' '}
                                  {currentEpoch.collisions.map((c) => c.summary).join(' | ')}
                                </span>
                              </div>
                            )}

                            <div className="sm-col-stack">
                              <div>
                                <div className="sm-card-title">What Happened</div>
                                <ul className="sm-list">
                                  {currentEpoch.events.map((ev, i) => (
                                    <li key={i} className="sm-list-item">
                                      {ev}
                                    </li>
                                  ))}
                                </ul>
                              </div>

                              <div>
                                <div className="sm-card-title">Linked Tickets Map</div>
                                <BlastRadiusSvg
                                  centerKey={currentEpoch.state.issue_key}
                                  centerLabel={currentEpoch.state.issue_summary}
                                  verdict={currentEpoch.verdict}
                                  neighbors={currentEpoch.state.neighbors}
                                  collisions={currentEpoch.collisions}
                                  onOpenIssue={(issueKey) =>
                                    void handleHeatmapCardClick(issueKey, true)
                                  }
                                />
                              </div>
                            </div>
                          </div>

                          {currentEpoch.receipt && (
                            <div className="sm-card-sunken">
                              <div className="sm-card-title">
                                <span className="sm-section-title">
                                  <ShieldCheck size={14} aria-hidden="true" /> Acceptance Criteria
                                  Verification
                                </span>
                                <StatusPill tone={verdictTone(currentEpoch.receipt.verdict)}>
                                  {getPlainVerdictLabel(currentEpoch.receipt.verdict)} (
                                  {currentEpoch.receipt.coverage_score}%)
                                </StatusPill>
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
                                        <td className="sm-cell-nowrap">
                                          <span className="sm-ac-id">{row.ac_id}</span>
                                        </td>
                                        <td>{row.requirement}</td>
                                        <td className="sm-cell-nowrap">
                                          <StatusPill
                                            tone={
                                              row.status === 'VERIFIED'
                                                ? 'pass'
                                                : row.status === 'FAILED'
                                                  ? 'blocked'
                                                  : 'drift'
                                            }
                                          >
                                            {row.status.charAt(0) +
                                              row.status.slice(1).toLowerCase()}
                                          </StatusPill>
                                        </td>
                                        <td className="sm-cell-nowrap">
                                          {Math.round(row.confidence * 100)}%
                                        </td>
                                        <td>{row.evidence_refs.join(', ') || '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                          {currentEpoch.autopsy && (
                            <div className="sm-card-sunken">
                              <div className="sm-card-title">
                                <span>Reopen Root-Cause Review</span>
                                <StatusPill tone="blocked" dot={false}>
                                  {currentEpoch.autopsy.from_status} →{' '}
                                  {currentEpoch.autopsy.to_status}
                                </StatusPill>
                              </div>
                              <p className="sm-m0-mb8">
                                <strong>Primary Cause:</strong>{' '}
                                {currentEpoch.autopsy.primary_cause}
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

                          <details className="sm-details" data-testid="engine-details">
                            <summary>
                              <span className="sm-title-group">
                                <SlidersHorizontal size={13} />
                                <span>
                                  Engine Details (Vector Clock, Token Compression &amp; Kernel
                                  Telemetry)
                                </span>
                              </span>
                              <ChevronDown size={14} />
                            </summary>
                            <p className="sm-meta-text">
                              Vector Clock: (J:{currentEpoch.clock.J}, C:{currentEpoch.clock.C}, A:
                              {currentEpoch.clock.A}) · Role: {currentEpoch.lens.role} · Format:{' '}
                              {currentEpoch.lens.format.toUpperCase()} · Tokens:{' '}
                              {currentEpoch.lens.raw_estimated_tokens} →{' '}
                              {currentEpoch.lens.estimated_tokens} ({currentEpoch.lens.savings_pct}%
                              saved
                              {currentEpoch.lens.toon_savings_pct !== undefined
                                ? `, TOON -${currentEpoch.lens.toon_savings_pct}%`
                                : ''}
                              ) · Reconciliation: Jaccard ≥ 0.72 + clause polarity guard
                            </p>
                            {currentEpoch.toon_preview && (
                              <pre className="sm-code">{currentEpoch.toon_preview}</pre>
                            )}
                          </details>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div className="sm-drawer-tour-footer">
                      <button
                        type="button"
                        className="sm-btn sm-btn-compact"
                        disabled={activeEpoch <= 1}
                        onClick={() => setActiveEpoch((prev) => Math.max(1, prev - 1))}
                      >
                        <ArrowLeft size={12} aria-hidden="true" /> Prev
                      </button>
                      <span className="sm-meta-text">
                        Step {activeEpoch} of {sandbox.epochs.length}
                      </span>
                      {activeEpoch < sandbox.epochs.length ? (
                        <button
                          type="button"
                          className="sm-btn sm-btn-primary sm-btn-compact"
                          onClick={() =>
                            setActiveEpoch((prev) => Math.min(sandbox.epochs.length, prev + 1))
                          }
                        >
                          Next <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="tour-connect-ide-cta"
                          className="sm-btn sm-btn-primary sm-btn-compact"
                          onClick={() => setDrawerMode('connect')}
                        >
                          Ready? Connect Your IDE <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <details className="sm-drawer-admin-tools">
                  <summary>
                    <span className="sm-title-group">
                      <Database size={13} aria-hidden="true" />
                      <span>Space Sample-Data Tools (Admins / Empty Spaces)</span>
                    </span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </summary>
                  <div className="sm-col-stack">
                    {liveIssues.length > 0 ? (
                      <div className="sm-banner sm-banner-drift" style={{ marginBottom: 0 }}>
                        <AlertTriangle size={14} className="sm-banner-icon" aria-hidden="true" />
                        <span>
                          Space <strong>{activeProjectKey}</strong> already has{' '}
                          <strong>{liveIssues.length}</strong> live ticket(s). Seeding or resetting
                          sample data writes to this space&apos;s Forge KVS storage.
                        </span>
                      </div>
                    ) : (
                      <p className="sm-meta-text" style={{ margin: 0 }}>
                        Populate an empty space with two sample tickets (
                        <code>{demoProjectKey}-100</code>, <code>{demoProjectKey}-101</code>) in
                        Forge KVS, or remove seeded sample records later.
                      </p>
                    )}

                    <div className="sm-actions">
                      <Tooltip content="Seed two sample Jira records into Forge KVS for quick exploration.">
                        <button
                          type="button"
                          className="sm-btn sm-btn-compact"
                          disabled={seedingDemo || resettingDemo || !activeProjectKey}
                          onClick={handleSeedDemo}
                        >
                          {seedingDemo && (
                            <Loader2 size={12} className="sm-spin" aria-hidden="true" />
                          )}
                          {seedingDemo ? 'Seeding…' : 'Seed Sample Tickets'}
                        </button>
                      </Tooltip>
                      <Tooltip content="Remove seeded demo records from Forge KVS." align="end">
                        <button
                          type="button"
                          data-testid="reset-demo-btn"
                          className="sm-btn sm-btn-compact"
                          disabled={seedingDemo || resettingDemo || !activeProjectKey}
                          onClick={() => setConfirmResetDemo(true)}
                        >
                          {resettingDemo ? (
                            <Loader2 size={12} className="sm-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw size={12} aria-hidden="true" />
                          )}
                          {resettingDemo ? 'Resetting…' : 'Reset Demo'}
                        </button>
                      </Tooltip>
                    </div>

                    <AnimatePresence initial={false}>
                      {confirmResetDemo && (
                        <InlineConfirmBar
                          key="confirm-reset-demo"
                          tone="danger"
                          testId="confirm-reset-demo"
                          message="Reset demo tickets in this space? This clears sample data."
                          confirmLabel={resettingDemo ? 'Resetting…' : 'Reset Demo'}
                          cancelLabel="Cancel"
                          busy={resettingDemo}
                          onConfirm={() => void handleResetDemo()}
                          onCancel={() => setConfirmResetDemo(false)}
                        />
                      )}
                    </AnimatePresence>
                  </div>
                </details>
              </div>
            )}
          </div>
        </SlideOverDrawer>
      )}
    </div>
  );
};
