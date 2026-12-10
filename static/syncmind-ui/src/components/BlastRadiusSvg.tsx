import React, { useId, useState } from 'react';
import { token } from '@atlaskit/tokens';
import { AlertTriangle, FileText, GitBranch, Ticket, User } from 'lucide-react';
import type { GraphNeighbor, IssueIndexSummary, NeighborCollision } from '../types';

interface BlastRadiusSvgProps {
  centerKey: string;
  centerLabel: string;
  verdict?: string | null;
  neighbors?: GraphNeighbor[];
  collisions?: NeighborCollision[];
  projectIssues?: IssueIndexSummary[];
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

const NODE_W = 132;
const NODE_H = 44;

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

export const BlastRadiusSvg: React.FC<BlastRadiusSvgProps> = ({
  centerKey,
  centerLabel,
  verdict,
  neighbors = [],
  collisions = [],
  projectIssues = []
}) => {
  const uid = useId().replace(/:/g, '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const width = 720;
  const height = 286;
  const cx = 360;
  const cy = 143;

  const collisionByKey = new Map<string, NeighborCollision[]>();
  for (const col of collisions) {
    const arr = collisionByKey.get(col.neighbor_key) ?? [];
    arr.push(col);
    collisionByKey.set(col.neighbor_key, arr);
  }

  const nodes: GraphNodeView[] = [
    {
      id: centerKey,
      label: centerKey,
      sub: verdict ?? 'ACTIVE TICKET',
      tooltip: `${centerKey}: ${centerLabel} (${verdict ?? 'ACTIVE'})`,
      x: cx,
      y: cy,
      kind: 'center',
      entityType: 'jira_issue',
      details: [centerLabel, `Current Status: ${verdict ?? 'Active Ticket'}`]
    }
  ];

  const links: Array<{ from: string; to: string; label: string; isConflict?: boolean; isHop2?: boolean }> = [];
  let hiddenCount = 0;

  if (neighbors.length > 0) {
    const allHop1 = neighbors.filter((n) => n.hop === 1);
    const allHop2 = neighbors.filter((n) => n.hop === 2);
    const hop1 = allHop1.slice(0, 6);
    const hop2 = allHop2.slice(0, 4);
    hiddenCount = Math.max(0, allHop1.length - hop1.length) + Math.max(0, allHop2.length - hop2.length);

    hop1.forEach((n, i) => {
      const angle = (i / Math.max(1, hop1.length)) * Math.PI * 2 - Math.PI / 2;
      const x = Math.round(cx + Math.cos(angle) * 192);
      const y = Math.round(cy + Math.sin(angle) * 92);
      const cols = collisionByKey.get(n.key) ?? [];
      const hasHighCollision = n.has_collision || cols.some((c) => c.severity === 'HIGH') || n.verdict === 'BLOCKED';
      const hasDrift = cols.length > 0 || n.verdict === 'DRIFT';
      const kind: GraphNodeView['kind'] =
        n.type === 'confluence_page'
          ? 'conf'
          : hasHighCollision
            ? 'blocked'
            : hasDrift
              ? 'drift'
              : 'hop1';
      nodes.push({
        id: n.key,
        label: n.type === 'confluence_page' ? `ADR #${n.key}` : n.key,
        sub: cols.length > 0 ? 'Conflict' : n.verdict && n.verdict !== 'UNAUDITED' ? n.verdict : n.relation,
        tooltip: `${n.key} (${n.type}, 1-hop, ${n.source}): ${n.title}${cols.length ? ` — ${cols[0].summary}` : ''}`,
        x,
        y,
        kind,
        entityType: n.type,
        hasCollision: cols.length > 0 || n.has_collision,
        details: [
          `Title: ${n.title}`,
          `Relation: ${n.relation} · Source: ${n.source === 'twg' ? 'Teamwork Graph' : n.source}`,
          ...(n.verdict ? [`Verdict: ${n.verdict}`] : []),
          ...cols.map((c) => `Conflict (${c.kind}): ${c.summary}`)
        ]
      });
      links.push({ from: centerKey, to: n.key, label: n.relation, isConflict: cols.length > 0 });
    });

    hop2.forEach((n, i) => {
      const angle = (i / Math.max(1, hop2.length)) * Math.PI * 2 + Math.PI / 4;
      const x = Math.round(cx + Math.cos(angle) * 282);
      const y = Math.round(cy + Math.sin(angle) * 108);
      const cols = collisionByKey.get(n.key) ?? [];
      const kind: GraphNodeView['kind'] =
        n.has_collision || n.verdict === 'BLOCKED'
          ? 'blocked'
          : cols.length > 0 || n.verdict === 'DRIFT'
            ? 'drift'
            : 'hop2';
      nodes.push({
        id: n.key,
        label: n.key,
        sub: cols.length > 0 ? 'Conflict' : '2-hop link',
        tooltip: `${n.key} (2-hop, ${n.source}): ${n.title}`,
        x,
        y,
        kind,
        entityType: n.type,
        hasCollision: cols.length > 0 || n.has_collision,
        details: [
          `Title: ${n.title}`,
          `Relation: ${n.relation} · Source: ${n.source === 'twg' ? 'Teamwork Graph' : n.source}`,
          ...cols.map((c) => `Conflict (${c.kind}): ${c.summary}`)
        ]
      });
      links.push({
        from: hop1[0]?.key ?? centerKey,
        to: n.key,
        label: '2-hop',
        isConflict: cols.length > 0,
        isHop2: true
      });
    });
  } else {
    const sample = projectIssues.slice(0, 6);
    hiddenCount = Math.max(0, projectIssues.length - sample.length);
    sample.forEach((iss, i) => {
      const angle = (i / Math.max(1, sample.length)) * Math.PI * 2 - Math.PI / 2;
      const x = Math.round(cx + Math.cos(angle) * 212);
      const y = Math.round(cy + Math.sin(angle) * 96);
      const kind: GraphNodeView['kind'] =
        iss.last_verdict === 'BLOCKED' || iss.reopen_count > 0
          ? 'blocked'
          : iss.last_verdict === 'DRIFT' || iss.dead_end_count > 0
            ? 'drift'
            : 'hop1';
      nodes.push({
        id: iss.issue_key,
        label: iss.issue_key,
        sub: iss.last_verdict ?? (iss.lease_holder ? 'Locked' : iss.issue_status),
        tooltip: `${iss.issue_key}: ${iss.issue_summary || iss.issue_status}`,
        x,
        y,
        kind,
        entityType: 'jira_issue',
        hasCollision: iss.last_verdict === 'BLOCKED',
        details: [
          iss.issue_summary || iss.issue_status,
          `Dead-ends saved: ${iss.dead_end_count} · Reopens: ${iss.reopen_count}`,
          `Active lock: ${iss.lease_holder ? `${iss.lease_holder.client}/${iss.lease_holder.model}` : 'Unlocked'}`
        ]
      });
      links.push({
        from: centerKey,
        to: iss.issue_key,
        label: `${iss.dead_end_count} dead-end${iss.dead_end_count === 1 ? '' : 's'}`,
        isConflict: iss.last_verdict === 'BLOCKED' || iss.last_verdict === 'DRIFT'
      });
    });
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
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

  return (
    <div className="sm-svg-wrap">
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

      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Linked tickets dependency map for ${centerLabel}`}
        style={{ display: 'block', borderRadius: 4 }}
      >
        <defs>
          <pattern
            id={`sm-grid-${uid}`}
            width="20"
            height="20"
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx="2"
              cy="2"
              r="1"
              fill={token('color.border', '#DFE1E6')}
              opacity="0.65"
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
          x="0"
          y="0"
          width={width}
          height={height}
          rx="4"
          fill={`url(#sm-grid-${uid})`}
        />

        {links.map((lk, idx) => {
          const a = nodeMap.get(lk.from);
          const b = nodeMap.get(lk.to);
          if (!a || !b) return null;

          const start = clipRayToBox(b.x, b.y, a.x, a.y, NODE_W / 2 + 2, NODE_H / 2 + 2);
          const end = clipRayToBox(a.x, a.y, b.x, b.y, NODE_W / 2 + 5, NODE_H / 2 + 5);
          const mx = (start.x + end.x) / 2;
          const my = (start.y + end.y) / 2;
          const dx = end.x - start.x;
          const dy = end.y - start.y;
          const len = Math.hypot(dx, dy) || 1;
          const curveOffset = Math.min(18, len * 0.08) * (idx % 2 === 0 ? 1 : -1);
          const qx = mx - (dy / len) * curveOffset;
          const qy = my + (dx / len) * curveOffset;
          const labelX = 0.25 * start.x + 0.5 * qx + 0.25 * end.x;
          const labelY = 0.25 * start.y + 0.5 * qy + 0.25 * end.y;
          const cleanLabel = lk.label.replace(/_/g, ' ').slice(0, 16);
          const labelW = Math.max(44, cleanLabel.length * 5.6 + 12);
          const related = isEdgeRelated(lk.from, lk.to);

          return (
            <g key={`${lk.from}-${lk.to}-${idx}`} opacity={related ? 1 : 0.24}>
              <path
                d={`M ${start.x} ${start.y} Q ${qx} ${qy} ${end.x} ${end.y}`}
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
              <rect
                x={labelX - labelW / 2}
                y={labelY - 8}
                width={labelW}
                height={16}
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
                x={labelX}
                y={labelY + 3}
                textAnchor="middle"
                fontSize="9"
                fontWeight="500"
                fill={
                  lk.isConflict
                    ? token('color.text.danger', '#AE2E24')
                    : token('color.text.subtle', '#44546F')
                }
              >
                {cleanLabel}
              </text>
            </g>
          );
        })}

        {nodes.map((n) => {
          const accent = accentFor(n.kind);
          const isSelected = selectedId === n.id;
          const isHovered = hoveredId === n.id;
          const related = isNodeRelated(n.id);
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
                  rx={9}
                  fill="none"
                  stroke={token('color.border.danger', '#C9372C')}
                  strokeWidth={1.3}
                  strokeDasharray="4 3"
                />
              )}

              <rect
                x={-NODE_W / 2}
                y={-NODE_H / 2}
                width={NODE_W}
                height={NODE_H}
                rx={6}
                fill={cardBg}
                stroke={borderColor}
                strokeWidth={isSelected || n.kind === 'center' ? 1.8 : 1.1}
              />

              {/* Left semantic color bar */}
              <rect
                x={-NODE_W / 2}
                y={-NODE_H / 2}
                width={4}
                height={NODE_H}
                rx={2}
                fill={accent}
              />

              <foreignObject x={-NODE_W / 2 + 10} y={-NODE_H / 2 + 7} width={16} height={16}>
                <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
                  {renderNodeGlyph(n)}
                </div>
              </foreignObject>

              <text
                x={-NODE_W / 2 + 28}
                y={-3}
                textAnchor="start"
                fontSize="11"
                fontWeight="600"
                fill={token('color.text', '#172B4D')}
              >
                {n.label.slice(0, 14)}
              </text>
              <text
                x={-NODE_W / 2 + 11}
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
                {n.sub.replace(/_/g, ' ').slice(0, 19)}
              </text>
            </g>
          );
        })}
      </svg>

      {selectedNode ? (
        <div className="sm-node-inspector">
          <div className="sm-title-group">
            {renderNodeGlyph(selectedNode)}
            <strong>{selectedNode.label}</strong>
            <span className="sm-pill sm-pill-neutral">{selectedNode.sub}</span>
          </div>
          {selectedNode.details.map((line, i) => (
            <div key={i} className="sm-subtitle">
              {line}
            </div>
          ))}
        </div>
      ) : (
        <div className="sm-meta-text" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
          <GitBranch size={12} /> Hover to highlight dependency paths, or click any node to inspect details.
        </div>
      )}
    </div>
  );
};
