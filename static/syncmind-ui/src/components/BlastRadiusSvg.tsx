import React, { useId, useState } from 'react';
import { token } from '@atlaskit/tokens';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ExternalLink, FileText, GitBranch, Ticket, User } from 'lucide-react';
import type { GraphNeighbor, IssueIndexSummary, NeighborCollision } from '../types';
import { formatNeighborNodeLabel, formatNeighborNodeTooltip } from '../utils/clarity';
import { SPRING_SOFT } from './UiPrimitives';

interface BlastRadiusSvgProps {
  centerKey: string;
  centerLabel: string;
  verdict?: string | null;
  neighbors?: GraphNeighbor[];
  collisions?: NeighborCollision[];
  projectIssues?: IssueIndexSummary[];
  onOpenIssue?: (issueKey: string) => void;
}

interface GraphNodeDraft {
  id: string;
  label: string;
  sub: string;
  tooltip: string;
  kind: 'center' | 'hop1' | 'hop2' | 'conf' | 'drift' | 'blocked';
  entityType: 'jira_issue' | 'confluence_page' | 'user' | 'team';
  hasCollision?: boolean;
  isAlert: boolean;
  details: string[];
  linkLabel: string;
  linkTooltip?: string;
  isConflict?: boolean;
  isHop2?: boolean;
}

interface GraphNodeView {
  id: string;
  label: string;
  sub: string;
  tooltip: string;
  x: number;
  y: number;
  kind: 'center' | 'hop1' | 'hop2' | 'conf' | 'drift' | 'blocked';
  entityType: 'jira_issue' | 'confluence_page' | 'user' | 'team';
  hasCollision?: boolean;
  details: string[];
}

interface GraphLinkView {
  from: string;
  to: string;
  label: string;
  tooltip?: string;
  isConflict?: boolean;
  isHop2?: boolean;
}

interface PlacedPill {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RenderedLink {
  key: string;
  from: string;
  to: string;
  pathD: string;
  tooltip: string;
  isConflict?: boolean;
  isHop2?: boolean;
  pill: PlacedPill | null;
}

const NODE_W = 136;
const NODE_H = 46;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.15;

function clampZoom(value: number): number {
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
  return Math.round(clamped * 100) / 100;
}

function normalizeLabelText(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function truncateText(raw: string, maxChars: number): string {
  const text = raw.trim();
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return '…';

  const limit = maxChars - 1;
  const minBreak = Math.floor(maxChars * 0.42);
  const spaceIdx = text.lastIndexOf(' ', limit);
  if (spaceIdx >= minBreak) {
    return `${text.slice(0, spaceIdx).replace(/[\s\-/,.:;]+$/, '')}…`;
  }

  for (let i = limit; i >= minBreak; i -= 1) {
    if (text[i] === '-' || text[i] === '/') {
      return `${text.slice(0, i).replace(/[\s\-/,.:;]+$/, '')}…`;
    }
  }

  return `${text.slice(0, limit).replace(/[\s\-/,.:;]+$/, '')}…`;
}

function clipRayToBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number,
  halfH: number
): { x: number; y: number } {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return { x: bx, y: by };
  const tx = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return {
    x: bx - dx * t,
    y: by - dy * t
  };
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  margin: number
): boolean {
  return (
    Math.abs(ax - bx) < (aw + bw) / 2 + margin &&
    Math.abs(ay - by) < (ah + bh) / 2 + margin
  );
}

function computeRingPositions(count: number): Array<{ x: number; y: number; angle: number }> {
  if (count <= 0) return [];
  if (count === 1) {
    return [{ x: 248, y: 0, angle: 0 }];
  }
  if (count === 2) {
    return [
      { x: -244, y: 0, angle: Math.PI },
      { x: 244, y: 0, angle: 0 }
    ];
  }
  if (count === 3) {
    const angles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
    return angles.map((angle) => ({
      x: Math.round(Math.cos(angle) * 246),
      y: Math.round(Math.sin(angle) * 134),
      angle
    }));
  }
  if (count === 4) {
    const angles = [(-3 * Math.PI) / 4, -Math.PI / 4, Math.PI / 4, (3 * Math.PI) / 4];
    return angles.map((angle) => ({
      x: Math.round(Math.cos(angle) * 248),
      y: Math.round(Math.sin(angle) * 136),
      angle
    }));
  }
  const rx = count === 5 ? 254 : 264;
  const ry = count === 5 ? 142 : 146;
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    return {
      x: Math.round(Math.cos(angle) * rx),
      y: Math.round(Math.sin(angle) * ry),
      angle
    };
  });
}

function resolveNonOverlappingPosition(
  startX: number,
  startY: number,
  dirX: number,
  dirY: number,
  existing: GraphNodeView[]
): { x: number; y: number } {
  let x = startX;
  let y = startY;
  for (let step = 0; step < 6; step += 1) {
    const blocked = existing.some((other) =>
      rectsOverlap(x, y, NODE_W, NODE_H, other.x, other.y, NODE_W, NODE_H, 24)
    );
    if (!blocked) break;
    x = Math.round(x + dirX * 48);
    y = Math.round(y + dirY * 32);
  }
  return { x, y };
}

function nodePillClass(node: GraphNodeView): string {
  if (node.kind === 'blocked') return 'sm-pill sm-pill-blocked';
  if (node.kind === 'drift') return 'sm-pill sm-pill-drift';
  if (node.kind === 'conf') return 'sm-pill sm-pill-purple';
  if (node.kind === 'center') return 'sm-pill sm-pill-brand';
  return 'sm-pill sm-pill-neutral';
}

export const BlastRadiusSvg: React.FC<BlastRadiusSvgProps> = ({
  centerKey,
  centerLabel,
  verdict,
  neighbors = [],
  collisions = [],
  projectIssues = [],
  onOpenIssue
}) => {
  const uid = useId().replace(/:/g, '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'alerts'>('all');
  const [zoom, setZoom] = useState<number>(1);

  const collisionByKey = new Map<string, NeighborCollision[]>();
  for (const col of collisions) {
    const arr = collisionByKey.get(col.neighbor_key) ?? [];
    arr.push(col);
    collisionByKey.set(col.neighbor_key, arr);
  }

  const hop1Drafts: GraphNodeDraft[] = [];
  const hop2Drafts: GraphNodeDraft[] = [];
  let hiddenCount = 0;

  if (neighbors.length > 0) {
    const seenKeys = new Set<string>([centerKey]);
    const dedupedNeighbors = neighbors.filter((n) => {
      if (seenKeys.has(n.key)) return false;
      seenKeys.add(n.key);
      return true;
    });

    const allHop1 = dedupedNeighbors.filter((n) => n.hop === 1);
    const allHop2 = dedupedNeighbors.filter((n) => n.hop === 2);
    const hop1 = allHop1.slice(0, 6);
    const hop2 = allHop2.slice(0, 4);
    hiddenCount = Math.max(0, allHop1.length - hop1.length) + Math.max(0, allHop2.length - hop2.length);

    hop1.forEach((n) => {
      const cols = collisionByKey.get(n.key) ?? [];
      const hasCollision = Boolean(n.has_collision || cols.length > 0);
      const hasHighCollision = Boolean(
        n.has_collision || cols.some((c) => c.severity === 'HIGH') || n.verdict === 'BLOCKED'
      );
      const hasDrift = Boolean(cols.length > 0 || n.verdict === 'DRIFT');
      const isAlert = Boolean(hasCollision || n.verdict === 'DRIFT' || n.verdict === 'BLOCKED');
      const kind: GraphNodeView['kind'] =
        n.type === 'confluence_page'
          ? 'conf'
          : hasHighCollision
            ? 'blocked'
            : hasDrift
              ? 'drift'
              : 'hop1';
      const nodeLabel = formatNeighborNodeLabel(n);
      const isPersonOrTeam = n.type === 'user' || n.type === 'team';
      hop1Drafts.push({
        id: n.key,
        label: nodeLabel,
        sub: cols.length > 0 ? 'Conflict' : n.verdict && n.verdict !== 'UNAUDITED' ? n.verdict : n.relation,
        tooltip: formatNeighborNodeTooltip(n, 1, cols[0]?.summary),
        kind,
        entityType: n.type,
        hasCollision,
        isAlert,
        details: [
          isPersonOrTeam
            ? `${n.type === 'user' ? 'Contributor' : 'Team'}: ${nodeLabel}`
            : `Title: ${n.title}`,
          `Relation: ${normalizeLabelText(n.relation)} · Source: ${n.source === 'twg' ? 'Teamwork Graph' : n.source}`,
          ...(n.verdict ? [`Verdict: ${n.verdict}`] : []),
          ...cols.map((c) => `Conflict (${c.kind}): ${c.summary}`)
        ],
        linkLabel: n.relation,
        isConflict: cols.length > 0 || hasHighCollision
      });
    });

    hop2.forEach((n) => {
      const cols = collisionByKey.get(n.key) ?? [];
      const hasCollision = Boolean(n.has_collision || cols.length > 0);
      const hasHighCollision = Boolean(
        n.has_collision || cols.some((c) => c.severity === 'HIGH') || n.verdict === 'BLOCKED'
      );
      const hasDrift = Boolean(cols.length > 0 || n.verdict === 'DRIFT');
      const isAlert = Boolean(hasCollision || n.verdict === 'DRIFT' || n.verdict === 'BLOCKED');
      const kind: GraphNodeView['kind'] =
        n.type === 'confluence_page'
          ? 'conf'
          : hasHighCollision
            ? 'blocked'
            : hasDrift
              ? 'drift'
              : 'hop2';
      const nodeLabel = formatNeighborNodeLabel(n);
      const isPersonOrTeam = n.type === 'user' || n.type === 'team';
      hop2Drafts.push({
        id: n.key,
        label: nodeLabel,
        sub: cols.length > 0 ? 'Conflict' : n.verdict && n.verdict !== 'UNAUDITED' ? n.verdict : '2-hop link',
        tooltip: formatNeighborNodeTooltip(n, 2, cols[0]?.summary),
        kind,
        entityType: n.type,
        hasCollision,
        isAlert,
        details: [
          isPersonOrTeam
            ? `${n.type === 'user' ? 'Contributor' : 'Team'}: ${nodeLabel}`
            : `Title: ${n.title}`,
          `Relation: ${normalizeLabelText(n.relation)} · Source: ${n.source === 'twg' ? 'Teamwork Graph' : n.source}`,
          ...(n.verdict ? [`Verdict: ${n.verdict}`] : []),
          ...cols.map((c) => `Conflict (${c.kind}): ${c.summary}`)
        ],
        linkLabel: '2-hop',
        linkTooltip: n.relation ? `2-hop (${normalizeLabelText(n.relation)})` : '2-hop',
        isConflict: cols.length > 0 || hasHighCollision,
        isHop2: true
      });
    });
  } else {
    const filteredIssues = projectIssues.filter((iss) => iss.issue_key !== centerKey);
    const sample = filteredIssues.slice(0, 6);
    hiddenCount = Math.max(0, filteredIssues.length - sample.length);
    sample.forEach((iss) => {
      const kind: GraphNodeView['kind'] =
        iss.last_verdict === 'BLOCKED' || iss.reopen_count > 0
          ? 'blocked'
          : iss.last_verdict === 'DRIFT' || iss.dead_end_count > 0
            ? 'drift'
            : 'hop1';
      const isAlert =
        iss.last_verdict === 'BLOCKED' ||
        iss.last_verdict === 'DRIFT' ||
        iss.reopen_count > 0 ||
        iss.dead_end_count > 0;
      hop1Drafts.push({
        id: iss.issue_key,
        label: iss.issue_key,
        sub: iss.last_verdict ?? (iss.lease_holder ? 'Locked' : iss.issue_status),
        tooltip: `${iss.issue_key}: ${iss.issue_summary || iss.issue_status}`,
        kind,
        entityType: 'jira_issue',
        hasCollision: iss.last_verdict === 'BLOCKED',
        isAlert,
        details: [
          iss.issue_summary || iss.issue_status,
          `Dead-ends saved: ${iss.dead_end_count} · Reopens: ${iss.reopen_count}`,
          `Active lock: ${iss.lease_holder ? `${iss.lease_holder.client}/${iss.lease_holder.model}` : 'Unlocked'}`
        ],
        linkLabel: `${iss.dead_end_count} dead-end${iss.dead_end_count === 1 ? '' : 's'}`,
        isConflict: iss.last_verdict === 'BLOCKED' || iss.last_verdict === 'DRIFT'
      });
    });
  }

  const totalPeripheralCount = hop1Drafts.length + hop2Drafts.length;
  const alertCount =
    hop1Drafts.filter((d) => d.isAlert).length + hop2Drafts.filter((d) => d.isAlert).length;

  const visibleHop1 = filterMode === 'alerts' ? hop1Drafts.filter((d) => d.isAlert) : hop1Drafts;
  const visibleHop2 = filterMode === 'alerts' ? hop2Drafts.filter((d) => d.isAlert) : hop2Drafts;

  const nodes: GraphNodeView[] = [
    {
      id: centerKey,
      label: centerKey,
      sub: verdict ?? 'ACTIVE TICKET',
      tooltip: `${centerKey}: ${centerLabel} (${verdict ?? 'ACTIVE'})`,
      x: 0,
      y: 0,
      kind: 'center',
      entityType: 'jira_issue',
      details: [centerLabel, `Current Status: ${verdict ?? 'Active Ticket'}`]
    }
  ];

  const links: GraphLinkView[] = [];

  const hop1Positions = computeRingPositions(visibleHop1.length);
  const placedHop1: GraphNodeView[] = [];

  visibleHop1.forEach((draft, i) => {
    const pos = hop1Positions[i];
    const placed: GraphNodeView = {
      id: draft.id,
      label: draft.label,
      sub: draft.sub,
      tooltip: draft.tooltip,
      x: pos.x,
      y: pos.y,
      kind: draft.kind,
      entityType: draft.entityType,
      hasCollision: draft.hasCollision,
      details: draft.details
    };
    nodes.push(placed);
    placedHop1.push(placed);
    links.push({
      from: centerKey,
      to: draft.id,
      label: draft.linkLabel,
      tooltip: draft.linkTooltip,
      isConflict: draft.isConflict
    });
  });

  if (visibleHop2.length > 0) {
    if (placedHop1.length === 0) {
      const fallbackPositions = computeRingPositions(visibleHop2.length);
      visibleHop2.forEach((draft, i) => {
        const pos = fallbackPositions[i];
        nodes.push({
          id: draft.id,
          label: draft.label,
          sub: draft.sub,
          tooltip: draft.tooltip,
          x: pos.x,
          y: pos.y,
          kind: draft.kind,
          entityType: draft.entityType,
          hasCollision: draft.hasCollision,
          details: draft.details
        });
        links.push({
          from: centerKey,
          to: draft.id,
          label: draft.linkLabel,
          tooltip: draft.linkTooltip,
          isConflict: draft.isConflict,
          isHop2: true
        });
      });
    } else {
      const parent = placedHop1[0];
      const parentAngle = Math.atan2(parent.y, parent.x);
      const spread = visibleHop2.length === 1 ? 0 : Math.min(0.62, 1.35 / (visibleHop2.length - 1));
      visibleHop2.forEach((draft, i) => {
        const angle = parentAngle + (i - (visibleHop2.length - 1) / 2) * spread;
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        const initialX = Math.round(parent.x + dirX * 224);
        const initialY = Math.round(parent.y + dirY * 126);
        const pos = resolveNonOverlappingPosition(initialX, initialY, dirX, dirY, nodes);
        nodes.push({
          id: draft.id,
          label: draft.label,
          sub: draft.sub,
          tooltip: draft.tooltip,
          x: pos.x,
          y: pos.y,
          kind: draft.kind,
          entityType: draft.entityType,
          hasCollision: draft.hasCollision,
          details: draft.details
        });
        links.push({
          from: parent.id,
          to: draft.id,
          label: draft.linkLabel,
          tooltip: draft.linkTooltip,
          isConflict: draft.isConflict,
          isHop2: true
        });
      });
    }
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const placedPills: PlacedPill[] = [];

  const renderedLinks: RenderedLink[] = [];
  links.forEach((lk, idx) => {
    const a = nodeMap.get(lk.from);
    const b = nodeMap.get(lk.to);
    if (!a || !b) return;

    const start = clipRayToBox(b.x, b.y, a.x, a.y, NODE_W / 2 + 2, NODE_H / 2 + 2);
    const end = clipRayToBox(a.x, a.y, b.x, b.y, NODE_W / 2 + 6, NODE_H / 2 + 6);
    const mx = (start.x + end.x) / 2;
    const my = (start.y + end.y) / 2;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const curveOffset =
      links.length <= 2 ? 0 : Math.min(14, len * 0.065) * (idx % 2 === 0 ? 1 : -1);
    const qx = mx + nx * curveOffset;
    const qy = my + ny * curveOffset;

    const pointAt = (t: number) => {
      const omt = 1 - t;
      return {
        x: omt * omt * start.x + 2 * omt * t * qx + t * t * end.x,
        y: omt * omt * start.y + 2 * omt * t * qy + t * t * end.y
      };
    };

    const fullRelation = normalizeLabelText(lk.label);
    const edgeTooltip = `${a.label} → ${b.label}: ${lk.tooltip ?? fullRelation}`;
    let chosenPill: PlacedPill | null = null;

    if (fullRelation.length > 0 && len >= 38) {
      const candidateVariants = [
        {
          text: truncateText(fullRelation, 16),
          ts: [0.5, 0.43, 0.57, 0.36, 0.64],
          offsets: [0, 10, -10]
        },
        {
          text: truncateText(fullRelation, 10),
          ts: [0.5, 0.42, 0.58],
          offsets: [0, 10, -10]
        }
      ];

      outer: for (const variant of candidateVariants) {
        const pillW = Math.max(40, Math.ceil(variant.text.length * 5.5 + 14));
        const pillH = 16;

        for (const perpOffset of variant.offsets) {
          for (const t of variant.ts) {
            const pt = pointAt(t);
            const lx = pt.x + nx * perpOffset;
            const ly = pt.y + ny * perpOffset;

            const hitsNode = nodes.some((n) => {
              const haloPad = n.hasCollision ? 8 : 0;
              return rectsOverlap(lx, ly, pillW, pillH, n.x, n.y, NODE_W + haloPad, NODE_H + haloPad, 5);
            });
            if (hitsNode) continue;

            const hitsPill = placedPills.some((p) =>
              rectsOverlap(lx, ly, pillW, pillH, p.x, p.y, p.w, p.h, 3)
            );
            if (hitsPill) continue;

            chosenPill = { text: variant.text, x: lx, y: ly, w: pillW, h: pillH };
            placedPills.push(chosenPill);
            break outer;
          }
        }
      }
    }

    renderedLinks.push({
      key: `${lk.from}-${lk.to}-${idx}`,
      from: lk.from,
      to: lk.to,
      pathD: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
      tooltip: edgeTooltip,
      isConflict: lk.isConflict,
      isHop2: lk.isHop2,
      pill: chosenPill
    });
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const halo = n.hasCollision ? 4 : 0;
    minX = Math.min(minX, n.x - NODE_W / 2 - halo);
    maxX = Math.max(maxX, n.x + NODE_W / 2 + halo);
    minY = Math.min(minY, n.y - NODE_H / 2 - halo);
    maxY = Math.max(maxY, n.y + NODE_H / 2 + halo);
  }

  for (const pill of placedPills) {
    minX = Math.min(minX, pill.x - pill.w / 2 - 2);
    maxX = Math.max(maxX, pill.x + pill.w / 2 + 2);
    minY = Math.min(minY, pill.y - pill.h / 2 - 2);
    maxY = Math.max(maxY, pill.y + pill.h / 2 + 2);
  }

  const padX = 28;
  const padY = 24;
  const spanW = Math.max(440, maxX - minX + padX * 2);
  const spanH = Math.max(180, maxY - minY + padY * 2);
  const contentCx = (minX + maxX) / 2;
  const contentCy = (minY + maxY) / 2;

  const vbW = spanW / zoom;
  const vbH = spanH / zoom;
  const vbX = contentCx - vbW / 2;
  const vbY = contentCy - vbH / 2;

  const activeFocusId = hoveredId ?? selectedId;
  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;

  const isEdgeRelated = (from: string, to: string) =>
    !activeFocusId || from === activeFocusId || to === activeFocusId;

  const isNodeRelated = (id: string) => {
    if (!activeFocusId || id === activeFocusId) return true;
    return links.some(
      (lk) =>
        (lk.from === activeFocusId && lk.to === id) ||
        (lk.to === activeFocusId && lk.from === id)
    );
  };

  const accentFor = (kind: GraphNodeView['kind']) => {
    if (kind === 'center') return token('color.background.brand.bold', '#0C66E4');
    if (kind === 'conf') return token('color.background.discovery.bold', '#5E4DB2');
    if (kind === 'blocked') return token('color.background.danger.bold', '#C9372C');
    if (kind === 'drift') return token('color.background.warning.bold', '#E56910');
    if (kind === 'hop2') return token('color.border.bold', '#8590A2');
    return token('color.background.success.bold', '#1F845A');
  };

  const renderNodeGlyph = (n: GraphNodeView) => {
    const color = accentFor(n.kind);
    if (n.hasCollision) return <AlertTriangle size={13} color={color} strokeWidth={2} />;
    if (n.entityType === 'confluence_page') return <FileText size={13} color={color} strokeWidth={2} />;
    if (n.entityType === 'user') return <User size={13} color={color} strokeWidth={2} />;
    return <Ticket size={13} color={color} strokeWidth={2} />;
  };

  const isEmptyAlertFilter = filterMode === 'alerts' && alertCount === 0;

  return (
    <div className="sm-svg-wrap">
      <div className="sm-graph-toolbar">
        <div className="sm-legend">
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.background.brand.bold', '#0C66E4') }} />
            Current
          </span>
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.background.success.bold', '#1F845A') }} />
            Synced 1-Hop
          </span>
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.background.discovery.bold', '#5E4DB2') }} />
            Confluence Spec
          </span>
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.background.warning.bold', '#E56910') }} />
            Spec Drift
          </span>
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.background.danger.bold', '#C9372C') }} />
            Conflict / Blocked
          </span>
          <span className="sm-legend-item">
            <i className="sm-dot" style={{ background: token('color.border.bold', '#8590A2') }} />
            2-Hop
          </span>
          {hiddenCount > 0 && <span className="sm-pill sm-pill-neutral">+{hiddenCount} more</span>}
        </div>

        <div className="sm-graph-controls">
          <div className="sm-graph-filter-group" role="group" aria-label="Filter dependency map nodes">
            <button
              type="button"
              className={`sm-graph-btn${filterMode === 'all' ? ' sm-graph-btn-active' : ''}`}
              aria-pressed={filterMode === 'all'}
              onClick={() => setFilterMode('all')}
            >
              All
            </button>
            <button
              type="button"
              className={`sm-graph-btn${filterMode === 'alerts' ? ' sm-graph-btn-active' : ''}`}
              aria-pressed={filterMode === 'alerts'}
              onClick={() => setFilterMode('alerts')}
            >
              Alerts Only{alertCount > 0 ? ` (${alertCount})` : ''}
            </button>
          </div>

          <div className="sm-graph-zoom-group" role="group" aria-label="Zoom dependency map">
            <button
              type="button"
              className="sm-graph-btn"
              aria-label="Zoom out"
              title="Zoom out"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
            >
              −
            </button>
            <button
              type="button"
              className={`sm-graph-btn${zoom === 1 ? ' sm-graph-btn-active' : ''}`}
              aria-label="Fit dependency map to view"
              title={`Fit to view (${Math.round(zoom * 100)}%)`}
              onClick={() => setZoom(1)}
            >
              Fit
            </button>
            <button
              type="button"
              className="sm-graph-btn"
              aria-label="Zoom in"
              title="Zoom in"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
            >
              +
            </button>
          </div>
        </div>
      </div>

      <svg
        width="100%"
        viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
        role="img"
        aria-label={`Linked tickets dependency map for ${centerLabel}`}
        style={{ display: 'block', borderRadius: 10, maxHeight: 390 }}
      >
        <defs>
          <pattern
            id={`sm-grid-${uid}`}
            width="22"
            height="22"
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx="2"
              cy="2"
              r="1"
              fill={token('color.border', '#DFE1E6')}
              opacity="0.42"
            />
          </pattern>
          <marker
            id={`sm-arrow-${uid}`}
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0.5,0.5 L6.5,3.5 L0.5,6.5 Z" fill={token('color.icon.subtle', '#626F86')} />
          </marker>
          <marker
            id={`sm-arrow-danger-${uid}`}
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0.5,0.5 L6.5,3.5 L0.5,6.5 Z" fill={token('color.border.danger', '#C9372C')} />
          </marker>
        </defs>

        <rect
          x={vbX}
          y={vbY}
          width={vbW}
          height={vbH}
          rx="4"
          fill={`url(#sm-grid-${uid})`}
        />

        {renderedLinks.map((lk) => {
          const related = isEdgeRelated(lk.from, lk.to);

          return (
            <g key={lk.key} opacity={related ? 1 : 0.24}>
              <title>{lk.tooltip}</title>
              <path
                d={lk.pathD}
                fill="none"
                stroke={
                  lk.isConflict
                    ? token('color.border.danger', '#C9372C')
                    : token('color.border.bold', '#8590A2')
                }
                strokeWidth={lk.isConflict ? 1.8 : 1.35}
                strokeDasharray={lk.isHop2 ? '4 3' : undefined}
                markerEnd={
                  lk.isConflict ? `url(#sm-arrow-danger-${uid})` : `url(#sm-arrow-${uid})`
                }
              />
              {lk.pill && (
                <>
                  <rect
                    x={lk.pill.x - lk.pill.w / 2}
                    y={lk.pill.y - lk.pill.h / 2}
                    width={lk.pill.w}
                    height={lk.pill.h}
                    rx={8}
                    fill={token('elevation.surface.raised', '#FFFFFF')}
                    stroke={
                      lk.isConflict
                        ? token('color.border.danger', '#F87168')
                        : token('color.border', '#DFE1E6')
                    }
                    strokeWidth={0.8}
                  />
                  <text
                    x={lk.pill.x}
                    y={lk.pill.y + 3}
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="500"
                    fill={
                      lk.isConflict
                        ? token('color.text.danger', '#AE2E24')
                        : token('color.text.subtle', '#44546F')
                    }
                  >
                    {lk.pill.text}
                  </text>
                </>
              )}
            </g>
          );
        })}

        {nodes.map((n) => {
          const accent = accentFor(n.kind);
          const isSelected = selectedId === n.id;
          const isHovered = hoveredId === n.id;
          const related = isNodeRelated(n.id);
          const displayLabel = truncateText(n.label, 15);
          const displaySub = truncateText(normalizeLabelText(n.sub), 20);
          const cardBg =
            n.kind === 'center'
              ? token('color.background.selected', '#E9F2FF')
              : token('elevation.surface.raised', '#FFFFFF');
          const borderColor =
            isSelected || isHovered
              ? token('color.border.brand', '#0C66E4')
              : n.kind === 'center'
                ? token('color.border.selected', '#85B8FF')
                : n.hasCollision
                  ? token('color.border.danger', '#F87168')
                  : token('color.border', '#DFE1E6');

          return (
            <g
              key={n.id}
              transform={`translate(${n.x}, ${n.y})`}
              role="button"
              tabIndex={0}
              aria-label={n.tooltip}
              aria-pressed={isSelected}
              style={{ cursor: 'pointer', transition: 'opacity 0.14s ease' }}
              opacity={related ? 1 : 0.35}
              onMouseEnter={() => setHoveredId(n.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => setSelectedId((prev) => (prev === n.id ? null : n.id))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedId((prev) => (prev === n.id ? null : n.id));
                }
              }}
            >
              <title>{n.tooltip}</title>

              {n.hasCollision && (
                <rect
                  x={-NODE_W / 2 - 4}
                  y={-NODE_H / 2 - 4}
                  width={NODE_W + 8}
                  height={NODE_H + 8}
                  rx={13}
                  fill="none"
                  stroke={token('color.border.danger', '#C9372C')}
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                  opacity={0.78}
                />
              )}

              <rect
                x={-NODE_W / 2}
                y={-NODE_H / 2}
                width={NODE_W}
                height={NODE_H}
                rx={10}
                fill={cardBg}
                stroke={borderColor}
                strokeWidth={isSelected || n.kind === 'center' ? 1.6 : 1}
              />

              {/* Soft inset semantic accent pill */}
              <rect
                x={-NODE_W / 2 + 5}
                y={-NODE_H / 2 + 9}
                width={3}
                height={NODE_H - 18}
                rx={1.5}
                fill={accent}
                opacity={0.85}
              />

              <foreignObject x={-NODE_W / 2 + 13} y={-NODE_H / 2 + 7} width={16} height={16}>
                <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
                  {renderNodeGlyph(n)}
                </div>
              </foreignObject>

              <text
                x={-NODE_W / 2 + 31}
                y={-3}
                textAnchor="start"
                fontSize="10.5"
                fontWeight="600"
                fontFamily="'Atlassian Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
                fill={token('color.text', '#172B4D')}
              >
                {displayLabel}
              </text>
              <text
                x={-NODE_W / 2 + 13}
                y={13}
                textAnchor="start"
                fontSize="9.5"
                fontWeight="500"
                fill={
                  n.hasCollision
                    ? token('color.text.danger', '#AE2E24')
                    : token('color.text.subtle', '#44546F')
                }
              >
                {displaySub}
              </text>
            </g>
          );
        })}
      </svg>

      {isEmptyAlertFilter && (
        <div
          className="sm-meta-text"
          style={{
            marginTop: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <span>
            {totalPeripheralCount > 0
              ? 'No conflicts, spec drift, or blocked nodes in this dependency map.'
              : 'No linked alert nodes available for this ticket.'}
          </span>
          {totalPeripheralCount > 0 && (
            <button
              type="button"
              className="sm-node-open-btn"
              onClick={() => setFilterMode('all')}
            >
              Show All ({totalPeripheralCount})
            </button>
          )}
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {selectedNode ? (
          <motion.div
            key={`inspector-${selectedNode.id}`}
            className="sm-node-inspector"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={SPRING_SOFT}
          >
            <div className="sm-node-inspector-head">
              <div className="sm-title-group">
                {renderNodeGlyph(selectedNode)}
                <span className="sm-key-badge">{selectedNode.label}</span>
                <span className={nodePillClass(selectedNode)}>
                  <span className="sm-pill-dot" aria-hidden="true" />
                  {normalizeLabelText(selectedNode.sub)}
                </span>
              </div>
              {selectedNode.entityType === 'jira_issue' &&
                selectedNode.id !== centerKey &&
                onOpenIssue && (
                  <button
                    type="button"
                    className="sm-node-open-btn"
                    onClick={() => onOpenIssue(selectedNode.id)}
                  >
                    Open Ticket
                    <ExternalLink size={12} aria-hidden="true" />
                  </button>
                )}
            </div>
            {selectedNode.details.map((line, i) => (
              <div key={i} className="sm-subtitle">
                {line}
              </div>
            ))}
          </motion.div>
        ) : (
          !isEmptyAlertFilter && (
            <div
              key="inspector-hint"
              className="sm-meta-text"
              style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <GitBranch size={12} aria-hidden="true" /> Hover to highlight dependency paths, or click any node to inspect details.
            </div>
          )
        )}
      </AnimatePresence>
    </div>
  );
};
