import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, router, rovo } from '@forge/bridge';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  FileText,
  GitFork,
  History,
  Info,
  Loader2,
  Lock,
  LockOpen,
  MessageSquarePlus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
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
  openHeatmapIssue,
  previewSecretRedaction
} from '../utils/clarity';
import { BlastRadiusSvg } from './BlastRadiusSvg';
import {
  ActorBadgeIcon,
  BackToTopButton,
  InlineConfirmBar,
  Keycap,
  LoadingSkeletonView,
  SPRING_SOFT,
  SPRING_TACTILE,
  StatusPill,
  SyncMindMark,
  ToastStack,
  Tooltip,
  type StatusPillTone,
  useCopiedKey,
  useToastQueue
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
type IssueTab = 'actions' | 'memory' | 'dependencies';
type AtomFilterTab = 'all' | 'dead-ends' | 'decisions' | 'invalidated';
type BusyAction =
  | null
  | 'audit'
  | 'save-dead-end'
  | 'save-decision'
  | 'save-evidence'
  | 'resolve-conflict'
  | 'post-comment'
  | 'release-lock'
  | 'preview-autopsy'
  | 'save-autopsy';

type PendingDiscardAction =
  | null
  | { type: 'close' }
  | { type: 'switchMode'; mode: Exclude<ComposerMode, null> }
  | { type: 'refresh' };

function verdictTone(verdict?: string | null): StatusPillTone {
  if (verdict === 'PASS') return 'pass';
  if (verdict === 'DRIFT') return 'drift';
  if (verdict === 'BLOCKED') return 'blocked';
  return 'neutral';
}

function formatAcStatusLabel(status: string): string {
  if (status === 'VERIFIED') return 'Verified';
  if (status === 'FAILED') return 'Failed';
  if (status === 'MISSING') return 'Missing';
  return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

function formatRemainingLease(expiresAt: string, nowMs: number): string {
  const diffSec = Math.floor((Date.parse(expiresAt) - nowMs) / 1000);
  if (Number.isNaN(diffSec)) return expiresAt;
  if (diffSec <= 0) return 'Expired (available to claim)';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs}s remaining`;
}

function formatCompactTime(iso: string, nowMs: number): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatAutopsyLaneLabel(lane: string): string {
  if (lane === 'INTENT_SPEC_DRIFT') return 'Spec & Intent Drift';
  if (lane === 'AGENT_COLLISION_HANDOFF') return 'Agent Handoff & Collision';
  if (lane === 'EVIDENCE_CONTRACT_GAP') return 'Evidence & Contract Gap';
  return lane.replace(/_/g, ' ');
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
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [previewAutopsy, setPreviewAutopsy] = useState<
    IssueMemoryState['reopen_autopsies'][number] | null
  >(null);
  const [confirmReleaseLock, setConfirmReleaseLock] = useState(false);

  const { copiedKey, markCopied } = useCopiedKey();
  const { toasts, pushToast, dismissToast } = useToastQueue();

  // Moment 1 Inline Composer state
  const [composerMode, setComposerMode] = useState<ComposerMode>(null);
  const [composerValidation, setComposerValidation] = useState<string | null>(null);
  const [pendingDiscardAction, setPendingDiscardAction] = useState<PendingDiscardAction>(null);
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

  // Tab navigation & collapsible alert strip state
  const [activeTab, setActiveTab] = useState<IssueTab>('actions');
  const [alertsExpanded, setAlertsExpanded] = useState(false);

  // Memory filter & AC evidence disclosure state
  const [atomFilter, setAtomFilter] = useState<AtomFilterTab>('all');
  const [atomSearch, setAtomSearch] = useState('');
  const [expandedAcRows, setExpandedAcRows] = useState<Record<string, boolean>>({});

  // Refs for smooth auto-scroll, retry, and keyboard shortcuts
  const retryActionRef = useRef<(() => Promise<void>) | null>(null);
  const composerCardRef = useRef<HTMLDivElement | null>(null);
  const autopsyCardRef = useRef<HTMLDivElement | null>(null);
  const atomSearchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusSearchRef = useRef(false);

  const setAtomSearchInputNode = useCallback((node: HTMLInputElement | null) => {
    atomSearchInputRef.current = node;
    if (node && pendingFocusSearchRef.current) {
      pendingFocusSearchRef.current = false;
      window.requestAnimationFrame(() => {
        node.focus();
        node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }, []);

  const busy = busyAction !== null;

  const isComposerDirty =
    composerMode !== null &&
    (composerMode === 'evidence'
      ? Boolean(evidenceClaim.trim() || evidenceArtifactRef.trim() || evidenceTestCommand.trim())
      : Boolean(
          noteSymbol.trim() || noteScope.trim() || noteStatement.trim() || noteFailureReason.trim()
        ));

  const loadPanel = useCallback(
    async (selectedRole = role, selectedFormat = format) => {
      setLoading(true);
      setError(null);
      try {
        const res = await invoke<IssuePanelResponse>('getIssuePanelData', {
          issueKey,
          role: selectedRole,
          format: selectedFormat
        });
        setData(res);
        retryActionRef.current = null;
        if (!res.state.lease) {
          setConfirmReleaseLock(false);
        }
        if (res.state.acceptance_criteria.length > 0) {
          setEvidenceAcId((prev) =>
            res.state.acceptance_criteria.some((ac) => ac.id === prev)
              ? prev
              : res.state.acceptance_criteria[0].id
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load SyncMind issue panel.';
        setError(msg);
        retryActionRef.current = () => loadPanel(selectedRole, selectedFormat);
      } finally {
        setLoading(false);
      }
    },
    [issueKey, role, format]
  );

  useEffect(() => {
    void loadPanel(role, format);
  }, [issueKey, role, format, loadPanel]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Warn on tab close/reload while composer has unsaved changes
  useEffect(() => {
    if (!isComposerDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isComposerDirty]);

  // Clear pending discard confirmation if the user clears the form manually
  useEffect(() => {
    if (!isComposerDirty && pendingDiscardAction) {
      setPendingDiscardAction(null);
    }
  }, [isComposerDirty, pendingDiscardAction]);

  // Smooth auto-scroll when opening a composer form
  useEffect(() => {
    if (!composerMode) return;
    const timer = window.setTimeout(() => {
      composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [composerMode]);

  const handleClosePreviewAutopsy = useCallback(() => {
    setPreviewAutopsy(null);
    pushToast('info', 'Closed autopsy preview.');
  }, [pushToast]);

  // Global keyboard shortcuts: Esc (cancel/close active overlay) and / (focus memory search)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pendingDiscardAction) {
          event.preventDefault();
          setPendingDiscardAction(null);
          return;
        }
        if (composerMode && activeTab === 'actions') {
          event.preventDefault();
          if (isComposerDirty) {
            setPendingDiscardAction({ type: 'close' });
            composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          } else {
            setComposerMode(null);
            setComposerValidation(null);
          }
          return;
        }
        if (previewAutopsy && activeTab === 'dependencies') {
          event.preventDefault();
          handleClosePreviewAutopsy();
          return;
        }
        if (confirmReleaseLock) {
          event.preventDefault();
          setConfirmReleaseLock(false);
          return;
        }
        if (alertsExpanded) {
          event.preventDefault();
          setAlertsExpanded(false);
          return;
        }
        return;
      }

      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          target?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        if (activeTab !== 'memory') {
          pendingFocusSearchRef.current = true;
          setActiveTab('memory');
        } else if (atomSearchInputRef.current) {
          atomSearchInputRef.current.focus();
          atomSearchInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    alertsExpanded,
    pendingDiscardAction,
    composerMode,
    isComposerDirty,
    previewAutopsy,
    confirmReleaseLock,
    handleClosePreviewAutopsy
  ]);

  const copyText = async (key: string, label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardFallback(null);
      markCopied(key);
      pushToast('success', `${label} copied to clipboard.`);
    } catch {
      setClipboardFallback({ label, text });
      pushToast('info', `${label} displayed below (clipboard unavailable — select & copy).`);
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

  const requestCloseComposer = () => {
    if (isComposerDirty) {
      setPendingDiscardAction({ type: 'close' });
      composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    setComposerMode(null);
    setComposerValidation(null);
    setPendingDiscardAction(null);
  };

  const openComposerMode = (mode: Exclude<ComposerMode, null>) => {
    setError(null);
    setComposerValidation(null);
    if (composerMode === mode) {
      if (isComposerDirty) {
        setPendingDiscardAction({ type: 'close' });
        composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        setComposerMode(null);
        setPendingDiscardAction(null);
      }
      return;
    }
    if (composerMode !== null && isComposerDirty) {
      setPendingDiscardAction({ type: 'switchMode', mode });
      composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    setPendingDiscardAction(null);
    setComposerMode(mode);
  };

  const handleRefreshClick = () => {
    if (isComposerDirty) {
      setActiveTab('actions');
      setPendingDiscardAction({ type: 'refresh' });
      window.setTimeout(() => {
        composerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
      return;
    }
    void loadPanel(role, format);
  };

  const confirmDiscardComposer = () => {
    const action = pendingDiscardAction;
    setPendingDiscardAction(null);
    resetComposerForms();
    setComposerValidation(null);
    if (!action || action.type === 'close') {
      setComposerMode(null);
    } else if (action.type === 'switchMode') {
      setComposerMode(action.mode);
    } else if (action.type === 'refresh') {
      setComposerMode(null);
      void loadPanel(role, format);
    }
  };

  const toggleAcRow = (acId: string) => {
    setExpandedAcRows((prev) => ({ ...prev, [acId]: !prev[acId] }));
  };

  const handleOpenLinkedIssue = (targetIssueKey: string) => {
    void (async () => {
      try {
        await openHeatmapIssue(targetIssueKey, false, (loc) => router.open(loc));
      } catch {
        pushToast('warning', `Unable to navigate directly to ${targetIssueKey} from this view.`);
      }
    })();
  };

  const handleSubmitNote = async (e: React.FormEvent, mode: 'dead-end' | 'decision') => {
    e.preventDefault();
    if (!noteSymbol.trim() || !noteStatement.trim()) {
      setComposerValidation(
        !noteSymbol.trim() && !noteStatement.trim()
          ? 'Enter both a topic/symbol and a clear statement before saving.'
          : !noteSymbol.trim()
            ? 'Enter a topic or symbol (for example, redis.session).'
            : 'Enter a clear statement describing the guardrail or rule.'
      );
      return;
    }
    const kind = mode === 'dead-end' ? 'NEGATIVE_KNOWLEDGE' : decisionKind;
    const payload = {
      issueKey,
      kind,
      symbol: noteSymbol.trim(),
      scope: noteScope.trim() || issueKey,
      statement: noteStatement.trim(),
      ...(mode === 'dead-end' && noteFailureReason.trim()
        ? { failure_reason: noteFailureReason.trim() }
        : {})
    };

    const runSave = async () => {
      setComposerValidation(null);
      setBusyAction(mode === 'dead-end' ? 'save-dead-end' : 'save-decision');
      setError(null);
      try {
        const res = await invoke<RecordNoteResponse>('recordIssueMemoryNote', payload);
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
        retryActionRef.current = null;
        await loadPanel(role, format);
        resetComposerForms();
        setComposerMode(null);
        setPendingDiscardAction(null);
        if (res.status === 'CONFLICT') {
          pushToast(
            'warning',
            `Contradictory directive detected (${res.conflicts.length}). Resolve it in the Conflict card.`
          );
        } else {
          const scrubNote =
            res.redaction_count > 0 ? ` (${res.redaction_count} secret(s) redacted)` : '';
          pushToast(
            'success',
            mode === 'dead-end'
              ? `Dead-End saved to ticket memory${scrubNote}.`
              : `Decision pinned (${kind.toLowerCase()})${scrubNote}.`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save working-memory note.';
        setError(msg);
        retryActionRef.current = runSave;
      } finally {
        setBusyAction(null);
      }
    };

    await runSave();
  };

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidenceAcId.trim() || !evidenceClaim.trim()) {
      setComposerValidation(
        !evidenceAcId.trim()
          ? 'Select or enter an Acceptance Criterion ID (for example, AC-1).'
          : 'Describe what was verified for this Acceptance Criterion.'
      );
      return;
    }
    const normalizedAcId = evidenceAcId.trim().toUpperCase();
    const payload = {
      issueKey,
      evidence: [
        {
          ac_id: normalizedAcId,
          claim: evidenceClaim.trim(),
          artifact_ref: evidenceArtifactRef.trim() || 'jira-ui-verification',
          ...(evidenceTestCommand.trim() ? { test_command: evidenceTestCommand.trim() } : {}),
          test_result: evidenceTestResult
        }
      ]
    };

    const runSubmit = async () => {
      setComposerValidation(null);
      setBusyAction('save-evidence');
      setError(null);
      try {
        const res = await invoke<SubmitEvidenceUiResponse>('submitIssueEvidenceUi', payload);
        setData((prev) => (prev ? { ...prev, state: res.state } : prev));
        retryActionRef.current = null;
        await loadPanel(role, format);
        resetComposerForms();
        setComposerMode(null);
        setPendingDiscardAction(null);
        const scrubNote =
          res.redaction_count > 0 ? ` (${res.redaction_count} secret(s) redacted)` : '';
        pushToast(
          'success',
          `Evidence recorded for ${normalizedAcId} — ${res.confidence_receipt.coverage_score}% (${getPlainVerdictLabel(res.confidence_receipt.verdict)})${scrubNote}.`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to record AC evidence.';
        setError(msg);
        retryActionRef.current = runSubmit;
      } finally {
        setBusyAction(null);
      }
    };

    await runSubmit();
  };

  const handleResolveConflict = async (
    resolution: 'KEEP_NEW' | 'KEEP_EXISTING' | 'INVALIDATE_BOTH',
    newAtomId: string,
    existingAtomId: string
  ) => {
    const runResolve = async () => {
      setBusyAction('resolve-conflict');
      setError(null);
      try {
        const res = await invoke<ResolveConflictUiResponse>('resolvePolarityConflictUi', {
          issueKey,
          resolution,
          new_atom_id: newAtomId,
          existing_atom_id: existingAtomId
        });
        if (!res.resolved) {
          const msg = res.rejected_reason ?? 'Conflict resolution was rejected by safety guardrails.';
          setError(msg);
          retryActionRef.current = () => loadPanel(role, format);
        } else {
          setData((prev) => (prev ? { ...prev, state: res.state } : prev));
          retryActionRef.current = null;
          await loadPanel(role, format);
          pushToast('success', `Conflict resolved (${resolution.replace(/_/g, ' ').toLowerCase()}).`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to resolve polarity conflict.';
        setError(msg);
        retryActionRef.current = runResolve;
      } finally {
        setBusyAction(null);
      }
    };

    await runResolve();
  };

  const handlePostReceiptComment = async () => {
    setBusyAction('post-comment');
    setError(null);
    try {
      const currentState = data?.state;
      const currentReceipt = currentState?.last_receipt;
      const markdown =
        currentReceipt && currentState
          ? buildPrReceiptMarkdown(issueKey, currentState, currentReceipt)
          : undefined;
      const res = await invoke<PostCommentResponse>('postReceiptCommentToJira', {
        issueKey,
        ...(markdown ? { markdown } : {})
      });
      if (res.posted) {
        retryActionRef.current = null;
        const scrubNote =
          res.redaction_count > 0 ? ` (${res.redaction_count} secret(s) scrubbed)` : '';
        pushToast(
          'success',
          `Receipt posted to Jira comments${res.comment_id ? ` (#${res.comment_id})` : ''}${scrubNote}.`
        );
      } else {
        setError('Unable to post receipt comment to Jira. Check ADD_COMMENTS permission.');
        retryActionRef.current = handlePostReceiptComment;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to post receipt comment to Jira.';
      setError(msg);
      retryActionRef.current = handlePostReceiptComment;
    } finally {
      setBusyAction(null);
    }
  };

  const handleShadowAudit = async () => {
    setBusyAction('audit');
    setError(null);
    try {
      await invoke('runShadowAuditLocal', { issueKey });
      retryActionRef.current = null;
      await loadPanel(role, format);
      let msg = 'Shadow Audit complete — Confidence Receipt updated.';
      try {
        const enabled = await rovo.isEnabled();
        if (enabled) {
          await rovo.open({
            type: 'forge',
            agentName: 'SyncMind Shadow Reviewer',
            agentKey: 'syncmind-shadow-reviewer',
            prompt: `Audit ${issueKey} AC-to-Evidence Confidence Receipt against Jira Acceptance Criteria and linked Confluence ADR.`
          });
          msg = 'Shadow Audit complete & Rovo Shadow Reviewer opened.';
        } else {
          msg = 'Shadow Audit complete (Rovo Chat is disabled on this site).';
        }
      } catch {
        msg = 'Shadow Audit complete — Confidence Receipt updated locally.';
      }
      pushToast('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Shadow audit failed.';
      setError(msg);
      retryActionRef.current = handleShadowAudit;
    } finally {
      setBusyAction(null);
    }
  };

  const handleReleaseLease = async () => {
    setBusyAction('release-lock');
    setError(null);
    try {
      await invoke('releaseIssueLease', { issueKey });
      setConfirmReleaseLock(false);
      retryActionRef.current = null;
      await loadPanel(role, format);
      pushToast('success', 'Active agent lock released.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to release lock.';
      setError(msg);
      retryActionRef.current = handleReleaseLease;
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunAutopsy = async (persist: boolean) => {
    setBusyAction(persist ? 'save-autopsy' : 'preview-autopsy');
    setError(null);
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
      retryActionRef.current = null;
      if (persist) {
        await loadPanel(role, format);
        pushToast('success', 'Reopen root-cause review saved to ticket history.');
      } else {
        pushToast('info', 'Reopen root-cause preview computed (dry run).');
      }
      window.setTimeout(() => {
        autopsyCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Autopsy failed.';
      setError(msg);
      retryActionRef.current = () => handleRunAutopsy(persist);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryError = () => {
    const fn = retryActionRef.current;
    if (fn) {
      void fn();
    } else {
      void loadPanel(role, format);
    }
  };

  if (loading && !data) {
    return <LoadingSkeletonView variant="panel" />;
  }

  const state = data?.state;
  const lens = data?.lens;
  const collisions = data?.collisions ?? [];
  const receipt = state?.last_receipt;
  const canEdit = data?.can_edit !== false;
  const canComment = data?.can_comment !== false;
  const allAtoms = state?.atoms ?? [];
  const deadEnds = allAtoms.filter((a) => a.status === 'DO_NOT_RETRY');
  const activeDecisions = allAtoms.filter(
    (a) => a.status === 'ACTIVE' && (a.kind === 'DECISION' || a.kind === 'CONTRACT')
  );
  const invalidatedAtoms = allAtoms.filter(
    (a) => a.status === 'SUPERSEDED' || a.status === 'INVALIDATED' || Boolean(a.invalid_at)
  );
  const totalMemoryCount = deadEnds.length + activeDecisions.length + invalidatedAtoms.length;
  const normalizedAtomSearch = atomSearch.trim().toLowerCase();
  const matchesAtomSearch = (atom: IssueMemoryState['atoms'][number]) => {
    if (!normalizedAtomSearch) return true;
    const haystack = [
      atom.symbol,
      atom.scope,
      atom.statement,
      atom.failure_reason ?? '',
      atom.kind,
      atom.status,
      atom.passport.client,
      atom.passport.model
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedAtomSearch);
  };
  const filteredDeadEnds = deadEnds.filter(matchesAtomSearch);
  const filteredDecisions = activeDecisions.filter(matchesAtomSearch);
  const filteredInvalidated = invalidatedAtoms.filter(matchesAtomSearch);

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

  const coverageScore = receipt?.coverage_score ?? 0;
  const hasFailedAc = Boolean(receipt && receipt.failed_acs.length > 0);
  const progressClass =
    hasFailedAc || receipt?.verdict === 'BLOCKED'
      ? 'sm-progress-blocked'
      : coverageScore >= 100 && receipt
        ? 'sm-progress-pass'
        : 'sm-progress-brand';

  const lensText =
    lens?.format === 'toon' && lens.toon_blocks
      ? `${lens.core_summary}\n\n${Object.values(lens.toon_blocks).join('\n\n')}`
      : JSON.stringify(lens ?? {}, null, 2);

  const displayedAutopsy =
    previewAutopsy ??
    (state && state.reopen_autopsies.length > 0
      ? state.reopen_autopsies[state.reopen_autopsies.length - 1]
      : null);

  // Unified collapsible alert strip metrics
  const hasSpecAlert = leaseStale || unresolvedDrifts.length > 0;
  const specAlertCount = (leaseStale ? 1 : 0) + unresolvedDrifts.length;
  const totalAlertCount = specAlertCount + collisions.length;
  const alertSummaryParts: string[] = [];
  if (leaseStale) {
    alertSummaryParts.push('Stale agent lock');
  }
  if (unresolvedDrifts.length > 0) {
    alertSummaryParts.push(
      unresolvedDrifts.length === 1
        ? 'Spec drift detected'
        : `${unresolvedDrifts.length} spec drift alerts`
    );
  }
  if (collisions.length > 0) {
    alertSummaryParts.push(
      collisions.length === 1
        ? `Sibling conflict on ${collisions[0].neighbor_key}`
        : `Sibling conflicts on ${collisions
            .slice(0, 2)
            .map((c) => c.neighbor_key)
            .join(', ')}${collisions.length > 2 ? ` +${collisions.length - 2}` : ''}`
    );
  }
  const alertSummaryLine = [
    `${totalAlertCount} active ${totalAlertCount === 1 ? 'alert' : 'alerts'}`,
    ...alertSummaryParts
  ].join(' · ');

  // 3-Tab badge metrics
  const missingOrFailedAcCount = receipt
    ? receipt.missing_acs.length + receipt.failed_acs.length
    : 0;
  const hasActionAlert = activeConflicts.length > 0 || missingOrFailedAcCount > 0;
  const actionsBadgeCount = hasActionAlert
    ? activeConflicts.length + missingOrFailedAcCount
    : (state?.acceptance_criteria.length ?? 0);
  const memoryBadgeCount = totalMemoryCount + timelineNodes.length;
  const hasDependencyAlert = collisions.length > 0;
  const dependenciesBadgeCount = hasDependencyAlert
    ? collisions.length
    : (state?.neighbors.length ?? 0);

  return (
    <div className="sm-shell">
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      <BackToTopButton threshold={360} />

      <section className="sm-zone" aria-label="Ticket Verdict and Active Lock">
        <div className="sm-header">
          <div className="sm-header-brand">
            <div className="sm-title-group">
              <SyncMindMark size={20} />
              <h2 className="sm-title">SyncMind</h2>
              <span className="sm-key-badge">{issueKey}</span>
              <StatusPill tone={verdictTone(receipt?.verdict)}>
                {getPlainVerdictLabel(receipt?.verdict)}
              </StatusPill>
              {!canEdit && (
                <StatusPill tone="neutral" dot={false}>
                  Read-Only
                </StatusPill>
              )}
            </div>
            <p className="sm-subtitle">
              {state?.issue_summary ||
                'Shared dead-end memory, live spec-change guard, and verified requirement proofs'}
            </p>
          </div>

          <div className="sm-header-controls">
            <Tooltip
              content={
                canEdit
                  ? 'Evaluate Acceptance Criteria against submitted proofs and open Rovo Shadow Reviewer.'
                  : 'Jira Edit Issues permission is required to run an audit.'
              }
              align="end"
            >
              <button
                type="button"
                className="sm-btn sm-btn-primary"
                disabled={busy || !canEdit}
                onClick={() => void handleShadowAudit()}
              >
                {busyAction === 'audit' ? (
                  <>
                    <Loader2 size={14} className="sm-spin" aria-hidden="true" />
                    Auditing…
                  </>
                ) : (
                  <>
                    <ShieldCheck size={14} strokeWidth={2} />
                    Run Shadow Audit
                  </>
                )}
              </button>
            </Tooltip>

            <Tooltip
              content={
                loading
                  ? 'Refreshing ticket state…'
                  : 'Sync latest Jira ACs, linked Confluence specs, and agent checkpoints.'
              }
              align="end"
            >
              <button
                type="button"
                className="sm-btn sm-btn-subtle sm-btn-icon"
                aria-label="Refresh"
                disabled={busy || loading}
                onClick={handleRefreshClick}
              >
                <RefreshCw
                  size={14}
                  strokeWidth={2}
                  className={loading ? 'sm-spin' : undefined}
                  aria-hidden="true"
                />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Retryable Error Card (preserves loaded data below) */}
        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="sm-error-card"
              role="alert"
              data-testid="issue-error-card"
              className="sm-error-card"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING_SOFT}
            >
              <div className="sm-error-card-head">
                <XCircle size={16} aria-hidden="true" />
                <span>SyncMind encountered an error</span>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.45 }}>{error}</div>
              <div className="sm-error-card-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn-primary sm-btn-compact"
                  disabled={busy || loading}
                  onClick={handleRetryError}
                >
                  <RefreshCw
                    size={12}
                    className={loading ? 'sm-spin' : undefined}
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

        {clipboardFallback && (
          <div className="sm-card sm-card-white sm-mb-12">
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

        {/* Unified Editorial Status Card (Calm Single Surface, Zero Nested Boxes) */}
        <div className="sm-status-card">
          <div className="sm-status-top">
            <div data-testid="clarity-status-banner" className="sm-status-headline-wrap">
              {clarityBanner.tone === 'pass' ? (
                <CheckCircle2
                  size={16}
                  className="sm-status-icon sm-status-icon-pass"
                  aria-hidden="true"
                />
              ) : clarityBanner.tone === 'blocked' ? (
                <ShieldAlert
                  size={16}
                  className="sm-status-icon sm-status-icon-blocked"
                  aria-hidden="true"
                />
              ) : clarityBanner.tone === 'drift' ? (
                <AlertTriangle
                  size={16}
                  className="sm-status-icon sm-status-icon-drift"
                  aria-hidden="true"
                />
              ) : (
                <Info
                  size={16}
                  className="sm-status-icon sm-status-icon-info"
                  aria-hidden="true"
                />
              )}
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <p className="sm-status-headline">{clarityBanner.headline}</p>
                {clarityBanner.detail && <p className="sm-status-detail">{clarityBanner.detail}</p>}
              </div>
            </div>

            <div
              className={`sm-lock-chip ${
                activeUnexpiredLease
                  ? leaseStale
                    ? 'sm-lock-chip-stale'
                    : 'sm-lock-chip-active'
                  : ''
              }`.trim()}
            >
              <span
                data-testid="clarity-lock-heading"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  fontWeight: 500,
                  minWidth: 0
                }}
              >
                <span
                  className={`sm-status-dot ${
                    activeUnexpiredLease
                      ? leaseStale
                        ? 'sm-status-dot-warn'
                        : 'sm-status-dot-live'
                      : 'sm-status-dot-idle'
                  }`}
                />
                {state?.lease ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      flexWrap: 'wrap'
                    }}
                  >
                    <ActorBadgeIcon actor={state.lease.holder.client} />
                    <strong>
                      {state.lease.holder.client}/{state.lease.holder.model}
                    </strong>
                    <span className="sm-meta-text">
                      · {formatRemainingLease(state.lease.expires_at, nowMs)}
                    </span>
                  </span>
                ) : (
                  <span>Unlocked · ready to claim</span>
                )}
              </span>

              {state?.lease && canEdit && (
                <Tooltip
                  content="Release this cooperative lock so another coding agent can claim the ticket."
                  align="end"
                >
                  <button
                    type="button"
                    className="sm-btn sm-btn-danger sm-btn-compact"
                    disabled={busy || confirmReleaseLock}
                    onClick={() => setConfirmReleaseLock(true)}
                  >
                    <LockOpen size={12} aria-hidden="true" /> Release Lock
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          <div className="sm-status-divider" />

          <div className="sm-status-progress-row">
            <div className="sm-status-progress-head">
              <span className="sm-section-title" data-testid="clarity-checklist-heading">
                Acceptance Criteria Verification
              </span>
              <span
                className={`sm-status-pct ${
                  hasFailedAc || receipt?.verdict === 'BLOCKED'
                    ? 'sm-status-pct-blocked'
                    : coverageScore >= 100 && receipt
                      ? 'sm-status-pct-pass'
                      : ''
                }`.trim()}
              >
                {coverageScore}%
              </span>
            </div>
            <progress
              data-testid="ac-progress-bar"
              className={`sm-progress ${progressClass}`}
              max={100}
              value={coverageScore}
              aria-label="Acceptance Criteria Coverage"
            />
            <div className="sm-meta-text">
              {state?.acceptance_criteria.length ?? 0} requirement(s) · {deadEnds.length}{' '}
              dead-end(s) saved
              {state?.lease?.intent ? ` · Active intent: ${state.lease.intent}` : ''}
            </div>
          </div>
        </div>

        {/* Destructive Confirmation for Release Lock */}
        <AnimatePresence initial={false}>
          {confirmReleaseLock && state?.lease && (
            <InlineConfirmBar
              key="release-lock-confirm"
              testId="release-lock-confirm"
              tone="danger"
              message="Release the active agent lock on this ticket? Another session may begin editing."
              confirmLabel="Release Lock"
              cancelLabel="Cancel"
              busy={busyAction === 'release-lock'}
              onConfirm={() => void handleReleaseLease()}
              onCancel={() => setConfirmReleaseLock(false)}
            />
          )}
        </AnimatePresence>

        {/* Quiet Collapsible Alert Pill-Bar: Spec-Change Guard & Sibling Collisions */}
        {totalAlertCount > 0 && (
          <div
            data-testid="issue-alert-strip"
            className={`sm-alert-strip ${
              collisions.length > 0 ? 'sm-alert-strip-danger' : 'sm-alert-strip-warn'
            }`}
          >
            <button
              type="button"
              data-testid="issue-alert-strip-toggle"
              className="sm-alert-strip-head"
              aria-expanded={alertsExpanded}
              onClick={() => setAlertsExpanded((prev) => !prev)}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 9,
                  minWidth: 0,
                  flex: '1 1 auto'
                }}
              >
                <span className="sm-alert-pill">{totalAlertCount}</span>
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {alertSummaryLine}
                </span>
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  fontWeight: 600,
                  flex: '0 0 auto'
                }}
              >
                {alertsExpanded ? 'Hide' : 'Review'}
                <ChevronDown
                  size={14}
                  className={alertsExpanded ? 'sm-chevron sm-chevron-open' : 'sm-chevron'}
                  aria-hidden="true"
                />
              </span>
            </button>

            <AnimatePresence initial={false}>
              {alertsExpanded && (
                <motion.div
                  key="sm-alert-strip-body"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={SPRING_SOFT}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="sm-alert-strip-body">
                    {hasSpecAlert && (
                      <div className="sm-alert-item">
                        <AlertTriangle
                          size={15}
                          className="sm-status-icon sm-status-icon-drift"
                          aria-hidden="true"
                        />
                        <div className="sm-banner-body">
                          <strong>Live Spec-Change Guard</strong>
                          {leaseStale && (
                            <div className="sm-subtitle" style={{ marginTop: 3 }}>
                              The active coding session started before the latest Jira or Confluence
                              spec edit.
                            </div>
                          )}
                          {unresolvedDrifts.length > 0 && (
                            <ul
                              style={{
                                margin: '6px 0 0 0',
                                paddingLeft: 16,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 3,
                                color: 'var(--sm-muted)',
                                fontSize: 12.5
                              }}
                            >
                              {unresolvedDrifts.map((flag) => (
                                <li key={flag.id}>{flag.reason}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}

                    {collisions.length > 0 && (
                      <div>
                        <div className="sm-card-title" style={{ marginBottom: 8 }}>
                          <span className="sm-section-title">
                            <ShieldAlert size={14} aria-hidden="true" /> Sibling Ticket Conflicts (
                            {collisions.length})
                          </span>
                          <div className="sm-actions">
                            <StatusPill tone="blocked">Cross-Ticket Guard</StatusPill>
                            {activeTab !== 'dependencies' && (
                              <button
                                type="button"
                                className="sm-btn sm-btn-compact"
                                onClick={() => setActiveTab('dependencies')}
                              >
                                View Linked Map
                              </button>
                            )}
                          </div>
                        </div>
                        <ul className="sm-list">
                          {collisions.map((col) => (
                            <li key={col.id} className="sm-list-item sm-dead-end">
                              <div className="sm-title-group" style={{ marginBottom: 3 }}>
                                <span className="sm-key-badge">{col.neighbor_key}</span>
                                <span className="sm-meta-text">
                                  {col.hop}-hop · {col.kind}
                                </span>
                              </div>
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
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* Tactile Recessed Segmented Control (Spring Sliding Pill) */}
      <div className="sm-tabs-sticky-wrap">
        <div className="sm-tabs" role="tablist" aria-label="Issue workspace sections">
          <button
            type="button"
            role="tab"
            id="sm-issue-tab-actions"
            data-testid="issue-tab-actions"
            aria-selected={activeTab === 'actions'}
            aria-controls="sm-issue-tabpanel-actions"
            className={`sm-tab ${activeTab === 'actions' ? 'sm-tab-active' : ''}`}
            onClick={() => setActiveTab('actions')}
          >
            {activeTab === 'actions' && (
              <motion.span
                layoutId="sm-issue-tab-indicator"
                className="sm-tab-indicator"
                transition={SPRING_TACTILE}
              />
            )}
            <ClipboardCheck size={14} aria-hidden="true" />
            <span>Checklist &amp; Actions</span>
            {(actionsBadgeCount > 0 || hasActionAlert) && (
              <span
                className={`sm-tab-count ${hasActionAlert ? 'sm-tab-count-alert' : ''}`}
                title={
                  hasActionAlert
                    ? `${activeConflicts.length} conflict(s), ${missingOrFailedAcCount} missing/failed AC(s)`
                    : `${actionsBadgeCount} tracked acceptance criteria`
                }
              >
                {actionsBadgeCount}
              </span>
            )}
            {isComposerDirty && activeTab !== 'actions' && (
              <span
                className="sm-status-dot sm-status-dot-warn"
                title="Unsaved composer draft preserved"
                aria-label="Unsaved composer draft"
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            id="sm-issue-tab-memory"
            data-testid="issue-tab-memory"
            aria-selected={activeTab === 'memory'}
            aria-controls="sm-issue-tabpanel-memory"
            className={`sm-tab ${activeTab === 'memory' ? 'sm-tab-active' : ''}`}
            onClick={() => setActiveTab('memory')}
          >
            {activeTab === 'memory' && (
              <motion.span
                layoutId="sm-issue-tab-indicator"
                className="sm-tab-indicator"
                transition={SPRING_TACTILE}
              />
            )}
            <History size={14} aria-hidden="true" />
            <span>Memory &amp; Handoffs</span>
            <span className="sm-tab-count">{memoryBadgeCount}</span>
          </button>

          <button
            type="button"
            role="tab"
            id="sm-issue-tab-dependencies"
            data-testid="issue-tab-dependencies"
            aria-selected={activeTab === 'dependencies'}
            aria-controls="sm-issue-tabpanel-dependencies"
            className={`sm-tab ${activeTab === 'dependencies' ? 'sm-tab-active' : ''}`}
            onClick={() => setActiveTab('dependencies')}
          >
            {activeTab === 'dependencies' && (
              <motion.span
                layoutId="sm-issue-tab-indicator"
                className="sm-tab-indicator"
                transition={SPRING_TACTILE}
              />
            )}
            <GitFork size={14} aria-hidden="true" />
            <span>Dependencies &amp; Reopen</span>
            <span
              className={`sm-tab-count ${hasDependencyAlert ? 'sm-tab-count-alert' : ''}`}
              title={
                hasDependencyAlert
                  ? `${collisions.length} sibling ticket conflict(s)`
                  : `${state?.neighbors.length ?? 0} linked ticket(s)`
              }
            >
              {dependenciesBadgeCount}
            </span>
          </button>
        </div>
      </div>

      {/* Tabbed Issue Workspace */}
      <AnimatePresence mode="wait" initial={false}>
        {activeTab === 'actions' && (
          <motion.section
            key="actions"
            role="tabpanel"
            id="sm-issue-tabpanel-actions"
            aria-labelledby="sm-issue-tab-actions"
            className="sm-zone"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SPRING_SOFT}
          >
            {/* 1. Polarity Conflict Resolution Card (only when active) */}
            {activeConflicts.length > 0 && (
              <div data-testid="polarity-conflict-card" className="sm-conflict-card sm-mb-12">
                <div className="sm-card-title">
                  <span className="sm-section-title">
                    <AlertTriangle size={15} className="sm-status-icon-drift" aria-hidden="true" />
                    Contradictory Directives Detected ({activeConflicts.length})
                  </span>
                  <StatusPill tone="blocked">Conflict Guard</StatusPill>
                </div>
                <ul className="sm-list">
                  {activeConflicts.map((pair) => (
                    <li key={pair.key} className="sm-list-item">
                      <div className="sm-title-group sm-m0-mb8">
                        <code>{pair.existingAtom.symbol}</code>
                        <span className="sm-meta-text">{pair.existingAtom.scope}</span>
                        {pair.protectsDeadEnd && (
                          <StatusPill tone="blocked">Protected Dead-End Guardrail</StatusPill>
                        )}
                      </div>
                      <div className="sm-conflict-diff">
                        <div className="sm-diff-box sm-diff-box-existing">
                          <div className="sm-meta-text">Existing directive</div>
                          <div style={{ marginTop: 2 }}>{pair.existingAtom.statement}</div>
                        </div>
                        <div className="sm-diff-box sm-diff-box-new">
                          <div className="sm-meta-text">New directive</div>
                          <div style={{ marginTop: 2 }}>{pair.newAtom.statement}</div>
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
                              void handleResolveConflict(
                                'KEEP_NEW',
                                pair.newAtom.id,
                                pair.existingAtom.id
                              )
                            }
                          >
                            {busyAction === 'resolve-conflict' ? (
                              <>
                                <Loader2 size={12} className="sm-spin" aria-hidden="true" />
                                Saving…
                              </>
                            ) : (
                              'Keep New'
                            )}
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

            {/* 2. Primary Reading Surface FIRST: Verification Checklist */}
            <div className="sm-card sm-card-white sm-mb-12">
              <div className="sm-card-title sm-narrow-stack">
                <span className="sm-section-title">
                  <ShieldCheck size={15} aria-hidden="true" /> Shadow Audit Receipt &amp;
                  Verification Checklist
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
                      className="sm-btn sm-btn-compact"
                      disabled={busy || !canComment}
                      onClick={() => void handlePostReceiptComment()}
                    >
                      {busyAction === 'post-comment' ? (
                        <>
                          <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                          Posting…
                        </>
                      ) : (
                        <>
                          <MessageSquarePlus size={13} aria-hidden="true" /> Post Receipt to Jira
                          Comment
                        </>
                      )}
                    </button>
                  </Tooltip>

                  {receipt && state && (
                    <Tooltip
                      content="Copy a clean Markdown table ready to paste into your pull request."
                      align="end"
                    >
                      <button
                        type="button"
                        className={`sm-btn sm-btn-compact ${
                          copiedKey === 'pr-receipt' ? 'sm-btn-copied' : ''
                        }`.trim()}
                        onClick={() =>
                          void copyText(
                            'pr-receipt',
                            'PR Receipt Markdown',
                            buildPrReceiptMarkdown(issueKey, state, receipt)
                          )
                        }
                      >
                        {copiedKey === 'pr-receipt' ? (
                          <motion.span
                            key="pr-check"
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={SPRING_TACTILE}
                            style={{ display: 'inline-flex', alignItems: 'center' }}
                          >
                            <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                          </motion.span>
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                        {copiedKey === 'pr-receipt' ? 'Copied' : 'Copy PR Receipt Markdown'}
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>

              {receipt ? (
                <>
                  <div className="sm-narrow-stack sm-m0-mb8">
                    <p className="sm-subtitle" style={{ margin: 0 }}>
                      {receipt.summary}
                    </p>
                    <span className="sm-meta-text">
                      {receipt.ac_matrix.filter((r) => r.status === 'VERIFIED').length}/
                      {receipt.ac_matrix.length} verified · {receipt.auditor.client}/
                      {receipt.auditor.model}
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
                          <th>Evidence</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receipt.ac_matrix.map((row) => {
                          const isExpanded = Boolean(expandedAcRows[row.ac_id]);
                          const hasMultipleRefs = row.evidence_refs.length > 1;
                          const hasLongSingleRef =
                            row.evidence_refs.length === 1 && row.evidence_refs[0].length > 34;
                          const isExpandable = hasMultipleRefs || hasLongSingleRef;

                          return (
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
                                  {formatAcStatusLabel(row.status)}
                                </StatusPill>
                              </td>
                              <td className="sm-cell-nowrap" style={{ color: 'var(--sm-muted)' }}>
                                {Math.round(row.confidence * 100)}%
                              </td>
                              <td>
                                {row.evidence_refs.length === 0 ? (
                                  <span className="sm-meta-text">—</span>
                                ) : !isExpandable ? (
                                  <code>{row.evidence_refs[0]}</code>
                                ) : isExpanded ? (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                    {row.evidence_refs.map((ref, refIdx) => (
                                      <code key={`${row.ac_id}-ref-${refIdx}`}>{ref}</code>
                                    ))}
                                    <div>
                                      <button
                                        type="button"
                                        className="sm-ac-expand-btn"
                                        aria-expanded={true}
                                        onClick={() => toggleAcRow(row.ac_id)}
                                      >
                                        <ChevronUp size={11} aria-hidden="true" />
                                        Hide details
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                    <code>
                                      {row.evidence_refs[0].length > 32
                                        ? `${row.evidence_refs[0].slice(0, 32)}…`
                                        : row.evidence_refs[0]}
                                    </code>
                                    <div>
                                      <button
                                        type="button"
                                        className="sm-ac-expand-btn"
                                        aria-expanded={false}
                                        onClick={() => toggleAcRow(row.ac_id)}
                                      >
                                        <ChevronDown size={11} aria-hidden="true" />
                                        {hasMultipleRefs
                                          ? `+${row.evidence_refs.length - 1} more`
                                          : 'Full ref'}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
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
                          <span className="sm-ac-id" style={{ marginRight: 8 }}>
                            {ac.id}
                          </span>
                          {ac.text}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="sm-empty-state">
                      <ClipboardCheck size={14} aria-hidden="true" />
                      <span>
                        Add bulleted Acceptance Criteria in the Jira description or click{' '}
                        <strong>+ Evidence</strong> below to attach proof.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3. Quiet Inline Memory Strip (Supporting Action Bar, Always Ready in DOM) */}
            <div ref={composerCardRef} data-testid="inline-composer" className="sm-composer-strip">
              <div className="sm-narrow-stack">
                <div style={{ minWidth: 0 }}>
                  <div className="sm-section-title">Add to Shared Ticket Memory</div>
                  <div className="sm-meta-text">
                    Shared with Cursor, Claude Code, Antigravity &amp; Rovo · 11-rule secret guard
                    active
                  </div>
                </div>
                <div className="sm-composer-modes" role="group" aria-label="Memory composer modes">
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
                      className={`sm-btn sm-btn-compact ${composerMode === 'dead-end' ? 'sm-btn-danger' : ''}`}
                      aria-pressed={composerMode === 'dead-end'}
                      disabled={!canEdit || busy}
                      onClick={() => openComposerMode('dead-end')}
                    >
                      <Ban size={13} aria-hidden="true" /> + Dead-End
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
                      className={`sm-btn sm-btn-compact ${composerMode === 'decision' ? 'sm-btn-primary' : ''}`}
                      aria-pressed={composerMode === 'decision'}
                      disabled={!canEdit || busy}
                      onClick={() => openComposerMode('decision')}
                    >
                      <BookmarkCheck size={13} aria-hidden="true" /> + Decision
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
                      className={`sm-btn sm-btn-compact ${composerMode === 'evidence' ? 'sm-btn-primary' : ''}`}
                      aria-pressed={composerMode === 'evidence'}
                      disabled={!canEdit || busy}
                      onClick={() => openComposerMode('evidence')}
                    >
                      <ClipboardCheck size={13} aria-hidden="true" /> + Evidence
                    </button>
                  </Tooltip>
                </div>
              </div>

              {!canEdit && (
                <p className="sm-subtitle" style={{ marginTop: 8 }}>
                  Read-only access — Jira <strong>Edit Issues</strong> permission is required to
                  record dead-ends, decisions, or verification evidence.
                </p>
              )}

              {/* Dirty-Form Guard Confirmation */}
              <AnimatePresence initial={false}>
                {pendingDiscardAction && (
                  <InlineConfirmBar
                    key="composer-discard-confirm"
                    testId="composer-discard-confirm"
                    tone="warning"
                    message="You have unsaved changes in the composer. Discard them or keep editing?"
                    confirmLabel="Discard Changes"
                    cancelLabel="Keep Editing"
                    onConfirm={confirmDiscardComposer}
                    onCancel={() => setPendingDiscardAction(null)}
                  />
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {composerMode && (
                  <motion.div
                    key={composerMode}
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={SPRING_SOFT}
                    style={{ overflow: 'hidden' }}
                  >
                    {activeUnexpiredLease && (
                      <div
                        className="sm-banner sm-banner-info"
                        style={{ marginTop: 12, marginBottom: 0 }}
                      >
                        <Lock size={14} className="sm-banner-icon" aria-hidden="true" />
                        <div className="sm-banner-body">
                          Advisory:{' '}
                          <strong>
                            {activeUnexpiredLease.holder.client}/{activeUnexpiredLease.holder.model}
                          </strong>{' '}
                          currently holds an active lock. Your human note will be recorded safely
                          alongside their session.
                        </div>
                      </div>
                    )}

                    {liveRedaction.count > 0 && (
                      <div
                        data-testid="redaction-preview-badge"
                        className="sm-banner sm-banner-drift"
                        style={{ marginTop: 12, marginBottom: 0 }}
                      >
                        <ShieldAlert size={15} className="sm-banner-icon" aria-hidden="true" />
                        <div className="sm-banner-body">
                          <strong>Secret Guard Active:</strong> {liveRedaction.badgeText}
                        </div>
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
                            onChange={(e) => {
                              setNoteSymbol(e.target.value);
                              if (composerValidation) setComposerValidation(null);
                            }}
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
                          onChange={(e) => {
                            setNoteStatement(e.target.value);
                            if (composerValidation) setComposerValidation(null);
                          }}
                          required
                        />
                        <input
                          className="sm-field"
                          name="failure_reason"
                          placeholder="Optional failure reason or error details"
                          value={noteFailureReason}
                          onChange={(e) => setNoteFailureReason(e.target.value)}
                        />
                        {composerValidation ? (
                          <div
                            role="alert"
                            className="sm-composer-hint"
                            style={{ color: 'var(--sm-blocked)', fontWeight: 500 }}
                          >
                            <AlertTriangle size={12} aria-hidden="true" /> {composerValidation}
                          </div>
                        ) : (
                          (!noteSymbol.trim() || !noteStatement.trim()) && (
                            <div className="sm-composer-hint">
                              Required: topic/symbol and what failed · Secrets are automatically
                              scrubbed.
                            </div>
                          )
                        )}
                        <div className="sm-narrow-stack">
                          <div className="sm-actions">
                            <button type="submit" className="sm-btn sm-btn-danger" disabled={busy}>
                              {busyAction === 'save-dead-end' ? (
                                <>
                                  <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                                  Saving…
                                </>
                              ) : (
                                <>
                                  <Ban size={13} aria-hidden="true" /> Save Dead-End Guardrail
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="sm-btn sm-btn-subtle"
                              disabled={busy}
                              onClick={requestCloseComposer}
                            >
                              Cancel
                            </button>
                          </div>
                          <span className="sm-composer-hint">
                            Press <Keycap>Esc</Keycap> to cancel
                          </span>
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
                            onChange={(e) =>
                              setDecisionKind(e.target.value as 'DECISION' | 'CONTRACT')
                            }
                          >
                            <option value="DECISION">Decision</option>
                            <option value="CONTRACT">Contract / Invariant</option>
                          </select>
                          <input
                            className="sm-field"
                            name="symbol"
                            placeholder="Topic or symbol (e.g. oauth.pkce)"
                            value={noteSymbol}
                            onChange={(e) => {
                              setNoteSymbol(e.target.value);
                              if (composerValidation) setComposerValidation(null);
                            }}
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
                          onChange={(e) => {
                            setNoteStatement(e.target.value);
                            if (composerValidation) setComposerValidation(null);
                          }}
                          required
                        />
                        {composerValidation ? (
                          <div
                            role="alert"
                            className="sm-composer-hint"
                            style={{ color: 'var(--sm-blocked)', fontWeight: 500 }}
                          >
                            <AlertTriangle size={12} aria-hidden="true" /> {composerValidation}
                          </div>
                        ) : (
                          (!noteSymbol.trim() || !noteStatement.trim()) && (
                            <div className="sm-composer-hint">
                              Required: topic/symbol and clear rule · Contradictory rules are
                              flagged automatically.
                            </div>
                          )
                        )}
                        <div className="sm-narrow-stack">
                          <div className="sm-actions">
                            <button type="submit" className="sm-btn sm-btn-primary" disabled={busy}>
                              {busyAction === 'save-decision' ? (
                                <>
                                  <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                                  Saving…
                                </>
                              ) : (
                                <>
                                  <BookmarkCheck size={13} aria-hidden="true" /> Save Decision
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="sm-btn sm-btn-subtle"
                              disabled={busy}
                              onClick={requestCloseComposer}
                            >
                              Cancel
                            </button>
                          </div>
                          <span className="sm-composer-hint">
                            Press <Keycap>Esc</Keycap> to cancel
                          </span>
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
                              onChange={(e) => {
                                setEvidenceAcId(e.target.value);
                                if (composerValidation) setComposerValidation(null);
                              }}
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
                              onChange={(e) => {
                                setEvidenceAcId(e.target.value);
                                if (composerValidation) setComposerValidation(null);
                              }}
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
                          onChange={(e) => {
                            setEvidenceClaim(e.target.value);
                            if (composerValidation) setComposerValidation(null);
                          }}
                          required
                        />
                        <input
                          className="sm-field"
                          name="test_command"
                          placeholder="Optional command run (e.g. npm test)"
                          value={evidenceTestCommand}
                          onChange={(e) => setEvidenceTestCommand(e.target.value)}
                        />
                        {composerValidation ? (
                          <div
                            role="alert"
                            className="sm-composer-hint"
                            style={{ color: 'var(--sm-blocked)', fontWeight: 500 }}
                          >
                            <AlertTriangle size={12} aria-hidden="true" /> {composerValidation}
                          </div>
                        ) : (
                          (!evidenceAcId.trim() || !evidenceClaim.trim()) && (
                            <div className="sm-composer-hint">
                              Required: Acceptance Criterion and verification claim · Updates
                              coverage immediately.
                            </div>
                          )
                        )}
                        <div className="sm-narrow-stack">
                          <div className="sm-actions">
                            <button type="submit" className="sm-btn sm-btn-primary" disabled={busy}>
                              {busyAction === 'save-evidence' ? (
                                <>
                                  <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                                  Saving…
                                </>
                              ) : (
                                <>
                                  <ClipboardCheck size={13} aria-hidden="true" /> Record
                                  Verification Proof
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="sm-btn sm-btn-subtle"
                              disabled={busy}
                              onClick={requestCloseComposer}
                            >
                              Cancel
                            </button>
                          </div>
                          <span className="sm-composer-hint">
                            Press <Keycap>Esc</Keycap> to cancel
                          </span>
                        </div>
                      </form>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.section>
        )}

        {activeTab === 'memory' && (
          <motion.section
            key="memory"
            role="tabpanel"
            id="sm-issue-tabpanel-memory"
            aria-labelledby="sm-issue-tab-memory"
            className="sm-zone"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SPRING_SOFT}
          >

        {/* Handoff Timeline Strip */}
        <div className="sm-card sm-card-white sm-mb-12">
          <div className="sm-card-title sm-narrow-stack">
            <span className="sm-section-title">
              <GitFork size={14} aria-hidden="true" /> Agent Handoff Timeline
            </span>
            <div className="sm-actions">
              {activeUnexpiredLease && <StatusPill tone="pass">Active Session</StatusPill>}
              <span className="sm-meta-text">{timelineNodes.length} recorded step(s)</span>
            </div>
          </div>
          <div data-testid="handoff-timeline-strip" className="sm-timeline-strip">
            {timelineNodes.length === 0 ? (
              <div className="sm-empty-state" style={{ width: '100%' }}>
                <GitFork size={14} aria-hidden="true" />
                <span>
                  No agent checkpoints or active locks yet. Handoffs across Cursor, Claude Code,
                  Antigravity, and reviewers appear chronologically here as work progresses.
                </span>
              </div>
            ) : (
              timelineNodes.map((node, idx) => {
                const compactTime = formatCompactTime(node.timestamp, nowMs);
                return (
                  <React.Fragment key={node.id}>
                    <div
                      className={`sm-timeline-node ${node.isActiveLock ? 'sm-timeline-node-active' : ''}`}
                    >
                      <div className="sm-composer-bar">
                        <span
                          className="sm-timeline-actor"
                          style={{ minWidth: 0, overflowWrap: 'anywhere' }}
                        >
                          <ActorBadgeIcon actor={node.actorLabel} />
                          <span>{node.actorLabel}</span>
                        </span>
                        <StatusPill tone={node.isActiveLock ? 'pass' : 'brand'}>
                          {node.isActiveLock ? 'Active Lock' : node.stepBadge}
                        </StatusPill>
                      </div>
                      <div className="sm-timeline-summary">{node.summary}</div>
                      {node.nextStep && (
                        <div
                          className="sm-meta-text"
                          style={{
                            paddingTop: 6,
                            borderTop: '1px solid var(--sm-hairline)',
                            color: 'var(--sm-muted)'
                          }}
                        >
                          <strong>Next:</strong> {node.nextStep}
                        </div>
                      )}
                      {(compactTime || (node.filesCount ?? 0) > 0) && (
                        <div
                          className="sm-meta-text"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            marginTop: 'auto',
                            paddingTop: 4
                          }}
                        >
                          {(node.filesCount ?? 0) > 0 ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <FileText size={11} aria-hidden="true" />
                              {node.filesCount} file{node.filesCount === 1 ? '' : 's'}
                            </span>
                          ) : (
                            <span />
                          )}
                          {compactTime && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <Clock size={11} aria-hidden="true" />
                              {compactTime}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    {idx < timelineNodes.length - 1 && (
                      <div className="sm-timeline-arrow" aria-hidden="true">
                        <ArrowRight size={15} />
                      </div>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </div>
        </div>

        {/* Unified Memory & Guardrails (with Filter Bar & / Search Shortcut) */}
        <div className="sm-card sm-mb-12">
          <div className="sm-card-title sm-narrow-stack">
            <span className="sm-section-title" data-testid="clarity-dead-ends-heading">
              <Ban size={14} /> Known Dead-Ends &amp; Memory Guardrails
            </span>
            <div className="sm-actions">
              <StatusPill tone="blocked">{deadEnds.length} Dead-Ends</StatusPill>
              <StatusPill tone="brand">{activeDecisions.length} Rules</StatusPill>
              {invalidatedAtoms.length > 0 && (
                <StatusPill tone="neutral" dot={false}>
                  {invalidatedAtoms.length} Invalidated
                </StatusPill>
              )}
            </div>
          </div>

          <div className="sm-atom-filter-bar" role="region" aria-label="Filter memory guardrails">
            <div className="sm-filter-chips" role="group" aria-label="Memory categories">
              <button
                type="button"
                className={`sm-chip ${atomFilter === 'all' ? 'sm-chip-active' : ''}`}
                aria-pressed={atomFilter === 'all'}
                onClick={() => setAtomFilter('all')}
              >
                All ({totalMemoryCount})
              </button>
              <button
                type="button"
                className={`sm-chip ${atomFilter === 'dead-ends' ? 'sm-chip-active' : ''}`}
                aria-pressed={atomFilter === 'dead-ends'}
                onClick={() => setAtomFilter('dead-ends')}
              >
                Dead-Ends ({deadEnds.length})
              </button>
              <button
                type="button"
                className={`sm-chip ${atomFilter === 'decisions' ? 'sm-chip-active' : ''}`}
                aria-pressed={atomFilter === 'decisions'}
                onClick={() => setAtomFilter('decisions')}
              >
                Decisions &amp; Contracts ({activeDecisions.length})
              </button>
              <button
                type="button"
                className={`sm-chip ${atomFilter === 'invalidated' ? 'sm-chip-active' : ''}`}
                aria-pressed={atomFilter === 'invalidated'}
                onClick={() => setAtomFilter('invalidated')}
              >
                Invalidated ({invalidatedAtoms.length})
              </button>
            </div>
            <div className="sm-search-input-wrap">
              <Search size={13} aria-hidden="true" />
              <input
                ref={setAtomSearchInputNode}
                type="search"
                className="sm-search-input"
                aria-label="Search ticket memory"
                placeholder="Search symbol, scope, or text..."
                value={atomSearch}
                onChange={(e) => setAtomSearch(e.target.value)}
              />
              {!atomSearch && <Keycap className="sm-search-kbd">/</Keycap>}
            </div>
          </div>

          {(() => {
            const showDeadEnds = atomFilter === 'all' || atomFilter === 'dead-ends';
            const showDecisions = atomFilter === 'all' || atomFilter === 'decisions';
            const showInvalidated =
              atomFilter === 'invalidated' ||
              (atomFilter === 'all' && filteredInvalidated.length > 0);
            const visibleMatchCount =
              (showDeadEnds ? filteredDeadEnds.length : 0) +
              (showDecisions ? filteredDecisions.length : 0) +
              (showInvalidated ? filteredInvalidated.length : 0);

            if (normalizedAtomSearch && visibleMatchCount === 0) {
              return (
                <div className="sm-empty-state sm-narrow-stack">
                  <span>
                    No memory entries match &quot;{atomSearch.trim()}&quot; in this view.
                  </span>
                  <button
                    type="button"
                    className="sm-btn sm-btn-compact"
                    onClick={() => {
                      setAtomSearch('');
                      setAtomFilter('all');
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              );
            }

            if (atomFilter === 'all' && totalMemoryCount === 0) {
              return (
                <div className="sm-empty-state">
                  <span>
                    No dead-ends or decisions saved yet. Use <strong>+ Dead-End</strong> or{' '}
                    <strong>+ Decision</strong> in Checklist &amp; Actions so every agent shares the
                    same guardrails.
                  </span>
                </div>
              );
            }

            return (
              <div className="sm-col-stack" style={{ gap: 10 }}>
                {showDeadEnds && (
                  <div>
                    <div className="sm-composer-bar" style={{ marginBottom: 6 }}>
                      <span className="sm-meta-text" style={{ fontWeight: 600 }}>
                        KNOWN DEAD-ENDS ({filteredDeadEnds.length})
                      </span>
                    </div>
                    {filteredDeadEnds.length === 0 ? (
                      <div className="sm-empty-state">
                        <span>
                          No dead-ends flagged yet. Click <strong>+ Dead-End</strong> in Checklist
                          &amp; Actions so no agent repeats a broken path.
                        </span>
                      </div>
                    ) : (
                      <ul className="sm-list">
                        {filteredDeadEnds.map((d) => (
                          <li key={d.id} className="sm-list-item sm-dead-end">
                            <div className="sm-title-group">
                              <strong>{d.symbol}</strong>
                              <code>{d.scope}</code>
                            </div>
                            <div style={{ marginTop: 3 }}>{d.failure_reason ?? d.statement}</div>
                            <div className="sm-meta-text" style={{ marginTop: 4 }}>
                              Recorded by {d.passport.client}/{d.passport.model} · Attempts avoided:{' '}
                              {d.failure_count ?? 1}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {showDecisions && (
                  <div>
                    <div className="sm-composer-bar" style={{ marginBottom: 6 }}>
                      <span className="sm-meta-text" style={{ fontWeight: 600 }}>
                        SHARED DECISIONS &amp; CONTRACTS ({filteredDecisions.length})
                      </span>
                    </div>
                    {filteredDecisions.length === 0 ? (
                      <div className="sm-empty-state">
                        <span>
                          No decisions pinned yet. Click <strong>+ Decision</strong> in Checklist
                          &amp; Actions to set rules every agent follows.
                        </span>
                      </div>
                    ) : (
                      <ul className="sm-list">
                        {filteredDecisions.map((d) => (
                          <li key={d.id} className="sm-list-item sm-decision-item">
                            <div className="sm-title-group">
                              <strong>{d.symbol}</strong>
                              <code>{d.scope}</code>
                              <span className="sm-pill sm-pill-neutral">{d.kind}</span>
                            </div>
                            <div style={{ marginTop: 3 }}>{d.statement}</div>
                            <div className="sm-meta-text" style={{ marginTop: 4 }}>
                              Recorded by {d.passport.client}/{d.passport.model}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {showInvalidated && (
                  <div>
                    <div className="sm-composer-bar" style={{ marginBottom: 6 }}>
                      <span className="sm-meta-text" style={{ fontWeight: 600 }}>
                        INVALIDATED / SUPERSEDED ({filteredInvalidated.length})
                      </span>
                    </div>
                    {filteredInvalidated.length === 0 ? (
                      <div className="sm-empty-state">
                        <span>No invalidated or superseded rules recorded for this ticket.</span>
                      </div>
                    ) : (
                      <ul className="sm-list">
                        {filteredInvalidated.map((d) => (
                          <li key={d.id} className="sm-list-item" style={{ opacity: 0.82 }}>
                            <div className="sm-title-group">
                              <strong style={{ textDecoration: 'line-through' }}>
                                {d.symbol}
                              </strong>
                              <code>{d.scope}</code>
                              <span className="sm-pill sm-pill-neutral">{d.status}</span>
                            </div>
                            <div className="sm-subtitle" style={{ marginTop: 3 }}>
                              {d.statement}
                            </div>
                            <div className="sm-meta-text" style={{ marginTop: 4 }}>
                              Recorded by {d.passport.client}/{d.passport.model}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
          </motion.section>
        )}

        {activeTab === 'dependencies' && (
          <motion.section
            key="dependencies"
            role="tabpanel"
            id="sm-issue-tabpanel-dependencies"
            aria-labelledby="sm-issue-tab-dependencies"
            className="sm-zone"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SPRING_SOFT}
          >
        {/* Linked Tickets Map + Reopen Root-Cause Review */}
        <div className="sm-workspace-grid">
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
              onOpenIssue={handleOpenLinkedIssue}
            />
          </div>

          <div ref={autopsyCardRef} className="sm-card">
            <div className="sm-card-title sm-narrow-stack">
              <span className="sm-section-title">
                <History size={14} aria-hidden="true" /> Reopen Root-Cause Review
              </span>
              <div className="sm-actions">
                {displayedAutopsy && (
                  <StatusPill tone={previewAutopsy ? 'drift' : 'neutral'} dot={Boolean(previewAutopsy)}>
                    {previewAutopsy ? 'Preview' : 'Saved'}
                  </StatusPill>
                )}
                {previewAutopsy ? (
                  <Tooltip content="Dismiss the dry-run autopsy preview." align="end">
                    <button
                      type="button"
                      data-testid="close-autopsy-preview-btn"
                      className="sm-btn sm-btn-compact"
                      disabled={busy}
                      onClick={handleClosePreviewAutopsy}
                    >
                      <X size={13} aria-hidden="true" />
                      Close Preview
                    </button>
                  </Tooltip>
                ) : (
                  <Tooltip
                    content="Run a non-mutating 3-lane root-cause preview across spec drift, handoffs, and proof gaps."
                    align="end"
                  >
                    <button
                      type="button"
                      data-testid="preview-autopsy-btn"
                      className="sm-btn sm-btn-compact"
                      disabled={busy}
                      onClick={() => void handleRunAutopsy(false)}
                    >
                      {busyAction === 'preview-autopsy' ? (
                        <>
                          <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                          Computing…
                        </>
                      ) : (
                        'Preview Autopsy'
                      )}
                    </button>
                  </Tooltip>
                )}
                {canEdit && state?.issue_status.toLowerCase().includes('reopen') && (
                  <button
                    type="button"
                    className="sm-btn sm-btn-primary sm-btn-compact"
                    disabled={busy}
                    onClick={() => void handleRunAutopsy(true)}
                  >
                    {busyAction === 'save-autopsy' ? (
                      <>
                        <Loader2 size={13} className="sm-spin" aria-hidden="true" />
                        Saving…
                      </>
                    ) : (
                      'Save Autopsy'
                    )}
                  </button>
                )}
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {displayedAutopsy ? (
                <motion.div
                  key={previewAutopsy ? 'autopsy-preview' : `autopsy-saved-${displayedAutopsy.triggered_at ?? 'latest'}`}
                  className="sm-col-stack"
                  style={{ gap: 10 }}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={SPRING_SOFT}
                >
                  <div className="sm-card-sunken">
                    <div className="sm-narrow-stack" style={{ marginBottom: 6 }}>
                      <StatusPill tone="brand" dot={false}>
                        {displayedAutopsy.from_status} → {displayedAutopsy.to_status}
                      </StatusPill>
                      {displayedAutopsy.triggered_at && (
                        <span className="sm-meta-text">
                          {formatCompactTime(displayedAutopsy.triggered_at, nowMs)}
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 500 }}>{displayedAutopsy.primary_cause}</div>
                  </div>

                  <ul className="sm-list">
                    {displayedAutopsy.lanes.map((lane) => {
                      const laneAccent =
                        lane.severity === 'HIGH'
                          ? 'var(--sm-blocked-bold)'
                          : lane.severity === 'MEDIUM'
                            ? 'var(--sm-drift-bold)'
                            : 'var(--sm-pass-bold)';
                      return (
                        <li
                          key={lane.lane}
                          className="sm-list-item sm-lane-item"
                          style={{ ['--sm-lane-accent' as string]: laneAccent }}
                        >
                          <div className="sm-composer-bar" style={{ marginBottom: 4 }}>
                            <strong>{formatAutopsyLaneLabel(lane.lane)}</strong>
                            <StatusPill
                              tone={
                                lane.severity === 'HIGH'
                                  ? 'blocked'
                                  : lane.severity === 'MEDIUM'
                                    ? 'drift'
                                    : 'pass'
                              }
                            >
                              {lane.severity.charAt(0) + lane.severity.slice(1).toLowerCase()}
                            </StatusPill>
                          </div>
                          {lane.findings.length > 1 ? (
                            <ul
                              style={{
                                margin: 0,
                                paddingLeft: 16,
                                color: 'var(--sm-muted)',
                                fontSize: 12.5
                              }}
                            >
                              {lane.findings.map((finding, idx) => (
                                <li key={`${lane.lane}-f-${idx}`}>{finding}</li>
                              ))}
                            </ul>
                          ) : (
                            <div className="sm-subtitle">{lane.findings.join(' ')}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {displayedAutopsy.recommended_actions.length > 0 && (
                    <div className="sm-card-sunken">
                      <div className="sm-meta-text" style={{ fontWeight: 600, marginBottom: 4 }}>
                        Recommended next steps
                      </div>
                      <ul
                        style={{
                          margin: 0,
                          paddingLeft: 16,
                          fontSize: 12.5,
                          color: 'var(--sm-text)'
                        }}
                      >
                        {displayedAutopsy.recommended_actions.map((action, idx) => (
                          <li key={`rec-${idx}`}>{action}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="autopsy-empty"
                  className="sm-empty-state"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                >
                  <span>
                    Runs automatically on Done → Reopened, or click <strong>Preview Autopsy</strong>
                    .
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Quiet Collapsed-by-default Engine Details Footer */}
      <details className="sm-details" data-testid="engine-details">
        <summary>
          <span className="sm-title-group">
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>Engine Details · Vector Clock, Token Compression &amp; Raw Kernel Payload</span>
          </span>
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="sm-card-title">
          <div className="sm-actions">
            <Tooltip content="Filter compiled Agent Context Lens by reviewer, coding agent, or spec-drift focus.">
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
              type="button"
              className={`sm-btn sm-btn-compact ${
                copiedKey === 'lens-payload' ? 'sm-btn-copied' : ''
              }`.trim()}
              onClick={() => void copyText('lens-payload', 'Agent Handoff Payload', lensText)}
            >
              {copiedKey === 'lens-payload' ? (
                <motion.span
                  key="lens-check"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={SPRING_TACTILE}
                  style={{ display: 'inline-flex', alignItems: 'center' }}
                >
                  <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                </motion.span>
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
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
