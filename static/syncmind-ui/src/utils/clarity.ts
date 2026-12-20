import { redactString } from '../../../../src/kernel/redactor';
import type {
  GraphNeighbor,
  IssueMemoryState,
  MemoryAtom,
  NeighborCollision,
  ProjectDashboardData
} from '../types';

export interface RedactionPreviewResult {
  count: number;
  types: string[];
  badgeText: string;
}

export function previewSecretRedaction(texts: Array<string | undefined>): RedactionPreviewResult {
  let total = 0;
  const types = new Set<string>();
  for (const raw of texts) {
    if (!raw) continue;
    const res = redactString(raw);
    total += res.redactionCount;
    for (const t of res.redactedTypes) types.add(t);
  }
  const typeList = Array.from(types);
  const badgeText =
    total > 0
      ? `${total} secret${total === 1 ? '' : 's'} will be redacted (${typeList.join(', ')})`
      : '';
  return { count: total, types: typeList, badgeText };
}

export function getPlainVerdictLabel(verdict?: string | null): string {
  if (verdict === 'PASS') return 'Verified';
  if (verdict === 'DRIFT') return 'Spec Changed';
  if (verdict === 'BLOCKED') return 'Action Needed';
  return 'Not Checked Yet';
}

export function getControlPlaneClarityBanner(
  stats: ProjectDashboardData['stats'] | undefined,
  activeProjectKey: string,
  isSandboxPreviewMode: boolean
): { tone: 'pass' | 'drift' | 'info'; headline: string; detail: string } {
  if (!activeProjectKey) {
    return {
      tone: 'info',
      headline: 'Ready to explore — run the 4-Step Interactive Demo or connect your coding IDE.',
      detail: 'No Jira space selected yet. Every coding agent shares dead-ends, active locks, and requirement proofs here.'
    };
  }
  if (isSandboxPreviewMode) {
    return {
      tone: 'info',
      headline: `Previewing SyncMind in space ${activeProjectKey} with simulated cross-agent tickets.`,
      detail: 'Open any real Jira ticket or click Connect IDE / Agent to start sharing live memory across Cursor, Claude Code, and Antigravity.'
    };
  }
  const alerts = (stats?.drift_or_blocked ?? 0) + (stats?.total_reopens ?? 0);
  if (alerts > 0) {
    return {
      tone: 'drift',
      headline: `${alerts} ticket${alerts === 1 ? '' : 's'} in ${activeProjectKey} ${alerts === 1 ? 'needs' : 'need'} attention due to spec updates, blockers, or reopens.`,
      detail: `${stats?.active_leases ?? 0} active work lock(s) · ${stats?.total_dead_ends ?? 0} known dead-end(s) saved so agents never repeat failed paths.`
    };
  }
  if ((stats?.total_issues ?? 0) > 0) {
    return {
      tone: 'pass',
      headline: `All ${stats?.total_issues ?? 0} tracked ticket(s) in ${activeProjectKey} are in sync.`,
      detail: `${stats?.active_leases ?? 0} active work lock(s) · ${stats?.total_dead_ends ?? 0} known dead-end(s) guarded.`
    };
  }
  return {
    tone: 'info',
    headline: `Space ${activeProjectKey} is connected and ready for your first AI coding session.`,
    detail: 'Run the 4-Step Demo below, open any Jira issue to add notes, or connect Cursor, Claude Code, Antigravity, or VS Code in one click.'
  };
}

export function getIssueClarityBanner(
  state: IssueMemoryState | undefined,
  collisions: NeighborCollision[],
  leaseStale: boolean
): { tone: 'pass' | 'drift' | 'blocked' | 'info'; headline: string; detail: string } {
  if (!state) {
    return {
      tone: 'info',
      headline: 'Loading ticket memory and verification status...',
      detail: ''
    };
  }
  const deadEndCount = state.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length;
  const unresolvedDrifts = state.drift_flags.filter((f) => !f.resolved).length;
  const verdict = state.last_receipt?.verdict;
  const coverage = state.last_receipt?.coverage_score ?? 0;

  if (verdict === 'BLOCKED' || collisions.length > 0) {
    return {
      tone: 'blocked',
      headline:
        collisions.length > 0
          ? `Cross-ticket conflict detected (${collisions.length}) — review sibling decisions before coding.`
          : `Verification blocked (${coverage}% of requirements verified) — fix failing or missing checks.`,
      detail: `${deadEndCount} known dead-end(s) guarded · ${state.checkpoints.length} recorded handoff step(s).`
    };
  }
  if (leaseStale || unresolvedDrifts > 0 || verdict === 'DRIFT') {
    return {
      tone: 'drift',
      headline: 'Requirements or linked specs changed during work — review updates before finishing.',
      detail: `${coverage}% requirements verified · ${unresolvedDrifts} open spec alert(s) · ${deadEndCount} known dead-end(s).`
    };
  }
  if (verdict === 'PASS') {
    return {
      tone: 'pass',
      headline: `All requirements verified (${coverage}%) and aligned with the latest Jira & Confluence specs.`,
      detail: `${deadEndCount} known dead-end(s) guarded · ${state.checkpoints.length} handoff step(s) recorded.`
    };
  }
  return {
    tone: 'info',
    headline: 'Ready for collaborative work — add a dead-end, decision, or verification proof below.',
    detail: `${state.acceptance_criteria.length} acceptance criteria tracked · ${deadEndCount} known dead-end(s) · ${state.checkpoints.length} handoff step(s).`
  };
}

export type RouterOpenFn = (location: string | { target: 'issue'; issueKey: string }) => Promise<void>;

export async function openHeatmapIssue(
  issueKey: string,
  isSandboxPreviewMode: boolean,
  routerOpen: RouterOpenFn
): Promise<{ navigated: boolean; notice?: string }> {
  if (isSandboxPreviewMode) {
    return {
      navigated: false,
      notice: `${issueKey} is a demo preview card. Seed sample tickets or open a real Jira ticket to view its live Issue Panel.`
    };
  }
  await routerOpen({ target: 'issue', issueKey });
  return { navigated: true };
}

export interface HandoffTimelineNode {
  id: string;
  actorLabel: string;
  stepBadge: string;
  summary: string;
  nextStep?: string;
  isActiveLock: boolean;
  timestamp: string;
  filesCount?: number;
}

export function buildHandoffTimelineNodes(
  state: IssueMemoryState | undefined,
  nowMs = Date.now()
): HandoffTimelineNode[] {
  if (!state) return [];

  const sortedCheckpoints = [...state.checkpoints].sort((a, b) => {
    if (a.clock.A !== b.clock.A) return a.clock.A - b.clock.A;
    return a.created_at.localeCompare(b.created_at);
  });

  const nodes: HandoffTimelineNode[] = sortedCheckpoints.map((cp) => ({
    id: cp.checkpoint_id,
    actorLabel: `${cp.passport.client}/${cp.passport.model}`,
    stepBadge: `Step ${cp.clock.A}`,
    summary: cp.summary || 'Progress checkpoint recorded',
    nextStep: cp.next_step || undefined,
    isActiveLock: false,
    timestamp: cp.created_at,
    filesCount: cp.files_touched.length
  }));

  if (state.lease) {
    const expMs = Date.parse(state.lease.expires_at);
    const isUnexpired = Number.isNaN(expMs) || expMs > nowMs;
    if (isUnexpired) {
      nodes.push({
        id: `active-lease-${state.lease.holder.session_id}`,
        actorLabel: `${state.lease.holder.client}/${state.lease.holder.model}`,
        stepBadge: 'ACTIVE LOCK',
        summary: state.lease.intent || 'Active editing session',
        isActiveLock: true,
        timestamp: state.lease.acquired_at
      });
    }
  }

  return nodes;
}

export interface ActivePolarityConflict {
  key: string;
  newAtom: MemoryAtom;
  existingAtom: MemoryAtom;
  protectsDeadEnd: boolean;
}

export function extractActiveConflicts(state: IssueMemoryState | undefined): ActivePolarityConflict[] {
  if (!state) return [];
  const activeById = new Map<string, MemoryAtom>();
  for (const atom of state.atoms) {
    if (atom.status === 'ACTIVE' || atom.status === 'DO_NOT_RETRY') {
      activeById.set(atom.id, atom);
    }
  }

  const seenPairs = new Set<string>();
  const conflicts: ActivePolarityConflict[] = [];

  for (const atom of activeById.values()) {
    if (!atom.conflicts_with_id) continue;
    const target = activeById.get(atom.conflicts_with_id);
    if (!target) continue;
    const pairKey = [atom.id, target.id].sort().join('::');
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    // Treat the newer atom (higher clock.A, or atom itself if equal) as newAtom
    const atomIsNewer = atom.clock.A >= target.clock.A;
    const newAtom = atomIsNewer ? atom : target;
    const existingAtom = atomIsNewer ? target : atom;
    conflicts.push({
      key: pairKey,
      newAtom,
      existingAtom,
      protectsDeadEnd:
        existingAtom.status === 'DO_NOT_RETRY' && newAtom.kind !== 'NEGATIVE_KNOWLEDGE'
    });
  }

  return conflicts;
}

export function formatConfluenceNodeLabel(key: string): string {
  const trimmed = key.trim();
  return /^adr/i.test(trimmed) ? trimmed : `ADR #${trimmed}`;
}

export function formatNeighborNodeLabel(
  neighbor: Pick<GraphNeighbor, 'key' | 'type' | 'title'>
): string {
  if (neighbor.type === 'confluence_page') return formatConfluenceNodeLabel(neighbor.key);
  if (neighbor.type === 'user' || neighbor.type === 'team') {
    const displayName = neighbor.title?.trim();
    return displayName || neighbor.key;
  }
  return neighbor.key;
}

export function formatNeighborNodeTooltip(
  neighbor: Pick<GraphNeighbor, 'key' | 'type' | 'title' | 'source'>,
  hop: 1 | 2,
  collisionSummary?: string
): string {
  const suffix = collisionSummary ? ` — ${collisionSummary}` : '';
  const label = formatNeighborNodeLabel(neighbor);
  if (neighbor.type === 'user' || neighbor.type === 'team') {
    return hop === 1
      ? `${label} (${neighbor.type}, 1-hop, ${neighbor.source})${suffix}`
      : `${label} (2-hop, ${neighbor.source})${suffix}`;
  }
  return hop === 1
    ? `${neighbor.key} (${neighbor.type}, 1-hop, ${neighbor.source}): ${neighbor.title}${suffix}`
    : `${neighbor.key} (2-hop, ${neighbor.source}): ${neighbor.title}${suffix}`;
}
