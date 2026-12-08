export type RoleLens = 'implementer' | 'model_handoff' | 'human_reviewer' | 'pm_drift';
export type LensFormat = 'json' | 'toon';

export interface VectorClock {
  /** Jira epoch: incremented on Jira issue updates (AC, status, links, labels). */
  J: number;
  /** Confluence version: updated when linked Confluence ADR/spec pages update. */
  C: number;
  /** Agent epoch: incremented on SyncMind agent checkpoints, evidence, or loop resolution. */
  A: number;
}

export interface AgentPassport {
  client: string;
  model: string;
  session_id: string;
}

export type AtomKind =
  | 'CONTRACT'
  | 'DECISION'
  | 'NEGATIVE_KNOWLEDGE'
  | 'CONTEXT_FACT'
  | 'EVIDENCE';

export type AtomStatus = 'ACTIVE' | 'SUPERSEDED' | 'INVALIDATED' | 'DO_NOT_RETRY';
export type MemoryTier = 'CORE' | 'ARCHIVAL';

export interface MemoryAtom {
  id: string;
  kind: AtomKind;
  symbol: string;
  scope: string;
  normalized_key: string;
  statement: string;
  tokens: string[];
  valid_at: string;
  invalid_at: string | null;
  ingested_at: string;
  status: AtomStatus;
  tier: MemoryTier;
  passport: AgentPassport;
  clock: VectorClock;
  attempt_signature?: string;
  failure_reason?: string;
  failure_count?: number;
  supersedes_id?: string;
  conflicts_with_id?: string;
  hit_count?: number;
  source_issue?: string;
  hop_distance?: number;
}

export interface IncomingAtomInput {
  kind: AtomKind;
  symbol: string;
  scope: string;
  statement: string;
  valid_at?: string;
  tier?: MemoryTier;
  explicit_invalidate?: boolean;
  supersedes_id?: string;
  attempt_signature?: string;
  failure_reason?: string;
}

export type ReconciliationOp = 'ADD' | 'UPDATE' | 'INVALIDATE' | 'NOOP' | 'CONFLICT';

export interface ReconciliationEvent {
  op: ReconciliationOp;
  atom_id: string;
  target_id?: string;
  normalized_key: string;
  jaccard: number;
  reason: string;
  timestamp: string;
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

export interface AcceptanceCriterion {
  id: string;
  text: string;
  required: boolean;
}

export interface EvidenceItem {
  ac_id: string;
  claim: string;
  artifact_ref: string;
  test_command?: string;
  test_result?: 'PASS' | 'FAIL' | 'SKIPPED';
  confidence?: number;
  submitted_at?: string;
  passport?: AgentPassport;
}

export type AuditVerdict = 'PASS' | 'DRIFT' | 'BLOCKED';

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
  lanes: [ReopenAutopsyLane, ReopenAutopsyLane, ReopenAutopsyLane];
  primary_cause: string;
  recommended_actions: string[];
}

export interface GraphNeighbor {
  key: string;
  type: 'jira_issue' | 'confluence_page' | 'user' | 'team';
  relation: string;
  hop: 1 | 2;
  title: string;
  summary?: string;
  source: 'twg' | 'jira_rest_fallback' | 'confluence_rest' | 'sandbox';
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

export interface ConfluenceAdrIssueStatus {
  issue_key: string;
  verdict: AuditVerdict | 'UNAUDITED';
  coverage_score: number;
  clock: VectorClock;
  drift_count: number;
  updated_at: string;
}

export interface ConfluenceAdrLinkState {
  page_id: string;
  updated_at: string;
  issues: Record<string, ConfluenceAdrIssueStatus>;
}

export interface ConfluenceSpecMeta {
  page_id: string;
  title?: string;
  space_key?: string;
  version: number;
  updated_at: string;
  content_hash: string;
  linked_issues: string[];
}

export interface CheckpointRecord {
  checkpoint_id: string;
  summary: string;
  files_touched: string[];
  next_step: string;
  passport: AgentPassport;
  clock: VectorClock;
  reconciliations: ReconciliationEvent[];
  created_at: string;
}

export interface IssueMemoryState {
  schema_version: 1;
  revision?: number;
  last_write_id?: string;
  project_key: string;
  issue_key: string;
  issue_summary: string;
  issue_status: string;
  clock: VectorClock;
  lease: LeaseRecord | null;
  acceptance_criteria: AcceptanceCriterion[];
  confluence_adr_refs: ConfluenceSpecMeta[];
  neighbors: GraphNeighbor[];
  atoms: MemoryAtom[];
  archival_count: number;
  checkpoints: CheckpointRecord[];
  evidence: EvidenceItem[];
  last_receipt: ConfidenceReceipt | null;
  shadow_verdicts: ConfidenceReceipt[];
  drift_flags: Array<{
    id: string;
    reason: string;
    severity: 'LOW' | 'MEDIUM' | 'HIGH';
    flagged_by: AgentPassport;
    clock: VectorClock;
    created_at: string;
    resolved?: boolean;
    resolved_at?: string;
  }>;
  reopen_autopsies: ReopenAutopsy[];
  processed_event_hashes: string[];
  redaction_stats: {
    total_redactions: number;
    last_redacted_types: string[];
  };
  updated_at: string;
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

export interface ArchivalPointer {
  id: string;
  kind: AtomKind;
  symbol: string;
  scope: string;
  estimated_tokens: number;
  page: number;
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
  lease: LeaseRecord | null;
  core_summary: string;
  sections: Record<string, unknown>;
  toon_blocks?: Record<string, string>;
  archival_pointers: ArchivalPointer[];
  pagination: {
    page: number;
    page_size: number;
    total_archival: number;
    has_more: boolean;
  };
}
