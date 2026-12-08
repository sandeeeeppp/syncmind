import React, { useState } from 'react';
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
  details: string[];
}

export const BlastRadiusSvg: React.FC<BlastRadiusSvgProps> = ({
  centerKey,
  centerLabel,
  verdict,
  neighbors = [],
  collisions = [],
  projectIssues = []
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const width = 680;
  const height = 270;
  const cx = 340;
  const cy = 135;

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
      sub: verdict ?? 'CORE',
      tooltip: `${centerKey}: ${centerLabel} (${verdict ?? 'CORE'})`,
      x: cx,
      y: cy,
      kind: 'center',
      details: [centerLabel, `Status/Verdict: ${verdict ?? 'CORE'}`]
    }
  ];

  const links: Array<{ from: string; to: string; label: string; isConflict?: boolean }> = [];
  let hiddenCount = 0;

  if (neighbors.length > 0) {
    const allHop1 = neighbors.filter((n) => n.hop === 1);
    const allHop2 = neighbors.filter((n) => n.hop === 2);
    const hop1 = allHop1.slice(0, 6);
    const hop2 = allHop2.slice(0, 4);
    hiddenCount = Math.max(0, allHop1.length - hop1.length) + Math.max(0, allHop2.length - hop2.length);

    hop1.forEach((n, i) => {
      const angle = (i / Math.max(1, hop1.length)) * Math.PI * 2 - Math.PI / 2;
      const x = Math.round(cx + Math.cos(angle) * 145);
      const y = Math.round(cy + Math.sin(angle) * 85);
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
        sub: cols.length > 0 ? 'COLLISION' : n.verdict && n.verdict !== 'UNAUDITED' ? n.verdict : n.relation,
        tooltip: `${n.key} (${n.type}, hop 1, ${n.source}): ${n.title}${cols.length ? ` — ${cols[0].summary}` : ''}`,
        x,
        y,
        kind,
        details: [
          `Title: ${n.title}`,
          `Type: ${n.type} · Relation: ${n.relation} · Source: ${n.source}`,
          ...(n.verdict ? [`Verdict: ${n.verdict}`] : []),
          ...cols.map((c) => `⚠ ${c.kind}: ${c.summary}`)
        ]
      });
      links.push({ from: centerKey, to: n.key, label: n.relation, isConflict: cols.length > 0 });
    });

    hop2.forEach((n, i) => {
      const angle = (i / Math.max(1, hop2.length)) * Math.PI * 2 + Math.PI / 4;
      const x = Math.round(cx + Math.cos(angle) * 260);
      const y = Math.round(cy + Math.sin(angle) * 105);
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
        sub: cols.length > 0 ? 'COLLISION' : 'hop-2',
        tooltip: `${n.key} (hop 2, ${n.source}): ${n.title}`,
        x,
        y,
        kind,
        details: [
          `Title: ${n.title}`,
          `Relation: ${n.relation} · Source: ${n.source}`,
          ...cols.map((c) => `⚠ ${c.kind}: ${c.summary}`)
        ]
      });
      links.push({ from: hop1[0]?.key ?? centerKey, to: n.key, label: '2-hop', isConflict: cols.length > 0 });
    });
  } else {
    const sample = projectIssues.slice(0, 6);
    hiddenCount = Math.max(0, projectIssues.length - sample.length);
    sample.forEach((iss, i) => {
      const angle = (i / Math.max(1, sample.length)) * Math.PI * 2 - Math.PI / 2;
      const x = Math.round(cx + Math.cos(angle) * 180);
      const y = Math.round(cy + Math.sin(angle) * 90);
      const kind: GraphNodeView['kind'] =
        iss.last_verdict === 'BLOCKED' || iss.reopen_count > 0
          ? 'blocked'
          : iss.last_verdict === 'DRIFT' || iss.dead_end_count > 0
            ? 'drift'
            : 'hop1';
      nodes.push({
        id: iss.issue_key,
        label: iss.issue_key,
        sub: iss.last_verdict ?? (iss.lease_holder ? 'LEASED' : iss.issue_status),
        tooltip: `${iss.issue_key}: ${iss.issue_summary || iss.issue_status}`,
        x,
        y,
        kind,
        details: [
          iss.issue_summary || iss.issue_status,
          `Clock: (J:${iss.clock.J}, C:${iss.clock.C}, A:${iss.clock.A}) · Dead-ends: ${iss.dead_end_count} · Reopens: ${iss.reopen_count}`,
          `Lease: ${iss.lease_holder ? `${iss.lease_holder.client}/${iss.lease_holder.model}` : 'Unlocked'}`
        ]
      });
      links.push({
        from: centerKey,
        to: iss.issue_key,
        label: `${iss.dead_end_count} dead-ends`,
        isConflict: iss.last_verdict === 'BLOCKED' || iss.last_verdict === 'DRIFT'
      });
    });
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;

  const fillFor = (kind: GraphNodeView['kind']) => {
    if (kind === 'center') return 'var(--ds-background-brand-bold, #0c66e4)';
    if (kind === 'conf') return 'var(--ds-background-discovery-bold, #5e4db2)';
    if (kind === 'blocked') return 'var(--ds-background-danger-bold, #ae2e24)';
    if (kind === 'drift') return 'var(--ds-background-warning-bold, #a54800)';
    if (kind === 'hop2') return 'var(--ds-background-neutral-bold, #5e6c84)';
    return 'var(--ds-background-success-bold, #1f845a)';
  };

  return (
    <div className="sm-svg-wrap">
      <div className="sm-legend">
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-brand-bold, #0c66e4)' }} /> Core</span>
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-success-bold, #1f845a)' }} /> Healthy 1-Hop</span>
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-discovery-bold, #5e4db2)' }} /> Confluence ADR</span>
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-warning-bold, #a54800)' }} /> Drift / Trap</span>
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-danger-bold, #ae2e24)' }} /> Collision / Blocked</span>
        <span><i className="sm-dot" style={{ background: 'var(--ds-background-neutral-bold, #5e6c84)' }} /> 2-Hop</span>
        {hiddenCount > 0 && <span className="sm-pill sm-pill-neutral">+{hiddenCount} more</span>}
      </div>

      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Blast radius graph for ${centerLabel}`}
      >
        <defs>
          <marker id="sm-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="var(--ds-icon-subtle, #8993a4)" />
          </marker>
        </defs>

        {links.map((lk, idx) => {
          const a = nodeMap.get(lk.from);
          const b = nodeMap.get(lk.to);
          if (!a || !b) return null;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          return (
            <g key={`${lk.from}-${lk.to}-${idx}`}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={lk.isConflict ? 'var(--ds-border-danger, #ae2e24)' : 'var(--ds-border, #b3bac5)'}
                strokeWidth={lk.isConflict ? '2' : '1.6'}
                strokeDasharray={lk.label === '2-hop' ? '4 3' : undefined}
                markerEnd="url(#sm-arrow)"
              />
              <text x={mx} y={my - 4} textAnchor="middle" fontSize="9" fill="var(--ds-text-subtle, #5e6c84)">
                {lk.label.slice(0, 18)}
              </text>
            </g>
          );
        })}

        {nodes.map((n) => (
          <g
            key={n.id}
            transform={`translate(${n.x}, ${n.y})`}
            style={{ cursor: 'pointer' }}
            onClick={() => setSelectedId((prev) => (prev === n.id ? null : n.id))}
          >
            <title>{n.tooltip}</title>
            <rect
              x={-54}
              y={-22}
              width={108}
              height={44}
              rx={8}
              fill={fillFor(n.kind)}
              stroke={selectedId === n.id ? 'var(--ds-text, #172b4d)' : 'var(--ds-surface-raised, #ffffff)'}
              strokeWidth={selectedId === n.id ? '3' : '2'}
            />
            <text
              x={0}
              y={-2}
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              fill="var(--ds-text-inverse, #ffffff)"
            >
              {n.label.slice(0, 14)}
            </text>
            <text x={0} y={13} textAnchor="middle" fontSize="9" fill="var(--ds-text-inverse, #ffffff)" opacity={0.9}>
              {n.sub.slice(0, 16)}
            </text>
          </g>
        ))}
      </svg>

      {selectedNode ? (
        <div className="sm-node-inspector">
          <strong>{selectedNode.label}</strong>
          {selectedNode.details.map((line, i) => (
            <div key={i} className="sm-subtitle">
              {line}
            </div>
          ))}
        </div>
      ) : (
        <div className="sm-subtitle">Click any graph node to inspect its relation, verdict, or collision details.</div>
      )}
    </div>
  );
};
