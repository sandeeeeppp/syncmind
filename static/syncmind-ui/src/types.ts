export type RoleLens = 'implementer' | 'model_handoff' | 'human_reviewer' | 'pm_drift';
export type LensFormat = 'json' | 'toon';
export type AuditVerdict = 'PASS' | 'DRIFT' | 'BLOCKED';

export interface VectorClock {
  J: number;
  C: number;
  A: number;
}

export interface AgentPassport {
  client: string;
  model: string;
  session_id: string;
}

export interface LeaseRecord {
  issue_key: string;
  token: string;
  holder: AgentPassport;
  intent: string;
  acquired_at: string;
  expires_at: string;
  clock_at_acquire: VectorClock;
}

export interface MemoryAtom {
  id: string;
  kind: string;
  symbol: string;
  scope: string;
  normalized_key?: string;
  statement: string;
  status: string;
  tier: string;
  passport: AgentPassport;
  clock: VectorClock;
  invalid_at?: string | null;
  conflicts_with_id?: string;
  failure_reason?: string;
  failure_count?: number;
}

export interface AcCoverageRow {
  ac_id: string;
  requirement: string;
  status: 'VERIFIED' | 'PARTIAL' | 'MISSING' | 'FAILED';
  evidence_refs: string[];
  confidence: number;
}

export interface ConfidenceReceipt {
  receipt_id: string;
  issue_key: string;
  verdict: AuditVerdict;
  coverage_score: number;
  clock_at_audit: VectorClock;
  stale_dimensions: Array<'J' | 'C' | 'A'>;
  missing_acs: string[];
  failed_acs: string[];
  ac_matrix: AcCoverageRow[];
  summary: string;
  auditor: AgentPassport;
  created_at: string;
}

export interface ReopenAutopsyLane {
  lane: 'INTENT_SPEC_DRIFT' | 'AGENT_COLLISION_HANDOFF' | 'EVIDENCE_CONTRACT_GAP';
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  findings: string[];
}

export interface ReopenAutopsy {
  autopsy_id: string;
  issue_key: string;
  triggered_at: string;
  from_status: string;
  to_status: string;
  clock: VectorClock;
  lanes: ReopenAutopsyLane[];
  primary_cause: string;
  recommended_actions: string[];
}

export interface GraphNeighbor {
  key: string;
  type: 'jira_issue' | 'confluence_page' | 'user' | 'team';
  relation: string;
  hop: 1 | 2;
  title: string;
  source: string;
  verdict?: AuditVerdict | 'UNAUDITED';
  has_collision?: boolean;
}

export interface NeighborCollision {
  id: string;
  neighbor_key: string;
  hop: 1 | 2;
  kind: 'CONTRACT_DIVERGENCE' | 'ACTIVE_LEASE_OVERLAP' | 'NEIGHBOR_BLOCKED_OR_DRIFT';
  severity: 'HIGH' | 'MEDIUM';
  symbol?: string;
  scope?: string;
  local_statement?: string;
  neighbor_statement?: string;
  summary: string;
}

export interface IssueMemoryState {
  project_key: string;
  issue_key: string;
  issue_summary: string;
  issue_status: string;
  clock: VectorClock;
  lease: LeaseRecord | null;
  acceptance_criteria: Array<{ id: string; text: string; required: boolean }>;
  neighbors: GraphNeighbor[];
  atoms: MemoryAtom[];
  checkpoints: Array<{
    checkpoint_id: string;
    summary: string;
    files_touched: string[];
    next_step: string;
    passport: AgentPassport;
    clock: VectorClock;
    created_at: string;
  }>;
  last_receipt: ConfidenceReceipt | null;
  drift_flags: Array<{
    id: string;
    reason: string;
    severity: string;
    clock?: VectorClock;
    created_at: string;
    resolved?: boolean;
  }>;
  reopen_autopsies: ReopenAutopsy[];
  redaction_stats: { total_redactions: number; last_redacted_types: string[] };
}

export interface CompiledLens {
  role: RoleLens;
  format: LensFormat;
  token_budget: number;
  estimated_tokens: number;
  raw_estimated_tokens: number;
  savings_pct: number;
  toon_savings_pct?: number;
  clock: VectorClock;
  core_summary: string;
  sections: Record<string, unknown>;
  toon_blocks?: Record<string, string>;
  pagination: {
    page: number;
    page_size: number;
    total_archival: number;
    has_more: boolean;
  };
}

export interface IssueIndexSummary {
  project_key: string;
  issue_key: string;
  issue_summary: string;
  issue_status: string;
  clock: VectorClock;
  lease_holder: AgentPassport | null;
  lease_expires_at: string | null;
  active_atom_count: number;
  dead_end_count: number;
  checkpoint_count: number;
  last_verdict: AuditVerdict | null;
  reopen_count: number;
  neighbor_keys: string[];
  confluence_page_ids: string[];
  updated_at: string;
}

export interface ProjectDashboardData {
  project_key: string;
  issues: IssueIndexSummary[];
  stats: {
    total_issues: number;
    active_leases: number;
    total_dead_ends: number;
    drift_or_blocked: number;
    total_reopens: number;
  };
}

export interface SandboxEpochSnapshot {
  epoch: 1 | 2 | 3 | 4;
  title: string;
  subtitle: string;
  events: string[];
  clock: VectorClock;
  active_lease_holder: string | null;
  dead_end_count: number;
  redaction_count: number;
  verdict: string;
  coverage_score: number;
  toon_preview: string | null;
  collisions: NeighborCollision[];
  state: IssueMemoryState;
  lens: CompiledLens;
  receipt: ConfidenceReceipt | null;
  autopsy: ReopenAutopsy | null;
}

export interface SandboxSimulationResult {
  project_key: string;
  issue_key: string;
  generated_at: string;
  preview_issues: IssueIndexSummary[];
  epochs: SandboxEpochSnapshot[];
}
