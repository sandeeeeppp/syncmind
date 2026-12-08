import {
  createInitialClock,
  evaluateLeaseAcquisition,
  isLeaseExpired,
  redactDeep,
  type AgentPassport,
  type ConfluenceSpecMeta,
  type IssueIndexSummary,
  type IssueMemoryState,
  type LeaseAttemptResult,
  type MemoryAtom
} from '../kernel';
import {
  assertValidIssueKey,
  assertValidPageId,
  assertValidProjectKey,
  confluenceSpecKey,
  extractProjectKey,
  issueArchivalChunkKey,
  issueIndexKey,
  issueIndexPrefix,
  issueStateKey
} from './keys';

export const MAX_KVS_VALUE_BYTES = 240 * 1024; // 240 KiB hard ceiling per Forge KVS key
export const SOFT_KVS_VALUE_BYTES = 220 * 1024; // 220 KiB safety threshold
export const MAX_KVS_TRANSACT_OPS = 25; // Forge KVS transact() hard cap per batch

export function chunkItems<T>(items: T[], chunkSize: number = MAX_KVS_TRANSACT_OPS): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  queryBeginsWith<T>(prefix: string, limit?: number): Promise<Array<{ key: string; value: T }>>;
  transactSetMany(items: Array<{ key: string; value: unknown }>): Promise<void>;
}

/**
 * Production @forge/kvs adapter (lazy-imported so pure unit tests run without Forge runtime).
 */
export class ForgeKvsStore implements KeyValueStore {
  private async getKvs() {
    const mod = await import('@forge/kvs');
    return mod;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const { kvs } = await this.getKvs();
    return kvs.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    assertWithinKvsBudget(key, value);
    const { kvs } = await this.getKvs();
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    const { kvs } = await this.getKvs();
    await kvs.delete(key);
  }

  async queryBeginsWith<T>(prefix: string, limit = 100): Promise<Array<{ key: string; value: T }>> {
    const { kvs, WhereConditions } = await this.getKvs();
    const out: Array<{ key: string; value: T }> = [];
    let cursor: string | undefined;

    do {
      const builder = kvs
        .query()
        .where('key', WhereConditions.beginsWith(prefix))
        .limit(Math.min(100, limit - out.length));
      if (cursor) builder.cursor(cursor);
      const res = await builder.getMany<T>();
      for (const item of res.results) {
        out.push({ key: item.key, value: item.value });
      }
      cursor = res.nextCursor;
    } while (cursor && out.length < limit);

    return out;
  }

  async transactSetMany(items: Array<{ key: string; value: unknown }>): Promise<void> {
    if (items.length === 0) return;
    for (const item of items) {
      assertWithinKvsBudget(item.key, item.value);
    }
    const { kvs } = await this.getKvs();
    for (const batch of chunkItems(items, MAX_KVS_TRANSACT_OPS)) {
      const tx = kvs.transact();
      for (const item of batch) {
        tx.set(item.key, item.value);
      }
      await tx.execute();
    }
  }
}

/**
 * In-memory transactional store for deterministic tests and local 4-epoch sandbox simulation.
 */
export class MemoryKvsStore implements KeyValueStore {
  private readonly map = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.map.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    const serialized = assertWithinKvsBudget(key, value);
    this.map.set(key, serialized);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async queryBeginsWith<T>(prefix: string, limit = 100): Promise<Array<{ key: string; value: T }>> {
    const out: Array<{ key: string; value: T }> = [];
    for (const [key, raw] of Array.from(this.map.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      if (key.startsWith(prefix)) {
        out.push({ key, value: JSON.parse(raw) as T });
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  async transactSetMany(items: Array<{ key: string; value: unknown }>): Promise<void> {
    if (items.length === 0) return;
    const serializedPairs: Array<[string, string]> = items.map((item) => [
      item.key,
      assertWithinKvsBudget(item.key, item.value)
    ]);
    for (const batch of chunkItems(serializedPairs, MAX_KVS_TRANSACT_OPS)) {
      for (const [k, s] of batch) {
        this.map.set(k, s);
      }
    }
  }

  snapshotKeys(): string[] {
    return Array.from(this.map.keys()).sort();
  }

  byteSizeOf(key: string): number {
    const raw = this.map.get(key);
    return raw ? Buffer.byteLength(raw, 'utf8') : 0;
  }
}

export function assertWithinKvsBudget(key: string, value: unknown): string {
  const json = JSON.stringify(value);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_KVS_VALUE_BYTES) {
    throw new Error(
      `KVS payload for "${key}" exceeds 240 KiB limit (${bytes} bytes > ${MAX_KVS_VALUE_BYTES}).`
    );
  }
  return json;
}

export function buildIssueIndexSummary(state: IssueMemoryState): IssueIndexSummary {
  const activeAtomCount = state.atoms.filter((a) => a.status === 'ACTIVE').length;
  const deadEndCount = state.atoms.filter((a) => a.status === 'DO_NOT_RETRY').length;
  const leaseActive = state.lease && !isLeaseExpired(state.lease) ? state.lease : null;

  return {
    project_key: state.project_key,
    issue_key: state.issue_key,
    issue_summary: state.issue_summary.slice(0, 180),
    issue_status: state.issue_status,
    clock: { ...state.clock },
    lease_holder: leaseActive ? leaseActive.holder : null,
    lease_expires_at: leaseActive ? leaseActive.expires_at : null,
    active_atom_count: activeAtomCount,
    dead_end_count: deadEndCount,
    checkpoint_count: state.checkpoints.length,
    last_verdict: state.last_receipt?.verdict ?? null,
    reopen_count: state.reopen_autopsies.length,
    neighbor_keys: state.neighbors.slice(0, 16).map((n) => n.key),
    confluence_page_ids: state.confluence_adr_refs.map((c) => c.page_id),
    updated_at: state.updated_at
  };
}

export function createBlankIssueState(
  issueKey: string,
  issueSummary = '',
  issueStatus = 'To Do',
  nowIso = new Date().toISOString()
): IssueMemoryState {
  const validKey = assertValidIssueKey(issueKey);
  const projectKey = extractProjectKey(validKey);
  return {
    schema_version: 1,
    project_key: projectKey,
    issue_key: validKey,
    issue_summary: issueSummary,
    issue_status: issueStatus,
    clock: createInitialClock(),
    lease: null,
    acceptance_criteria: [],
    confluence_adr_refs: [],
    neighbors: [],
    atoms: [],
    archival_count: 0,
    checkpoints: [],
    evidence: [],
    last_receipt: null,
    shadow_verdicts: [],
    drift_flags: [],
    reopen_autopsies: [],
    processed_event_hashes: [],
    redaction_stats: { total_redactions: 0, last_redacted_types: [] },
    updated_at: nowIso
  };
}

export class SyncMindRepository {
  constructor(private readonly store: KeyValueStore = new ForgeKvsStore()) {}

  async getIssueState(issueKey: string): Promise<IssueMemoryState | undefined> {
    const validKey = assertValidIssueKey(issueKey);
    const projectKey = extractProjectKey(validKey);
    return this.store.get<IssueMemoryState>(issueStateKey(projectKey, validKey));
  }

  async getOrCreateIssueState(
    issueKey: string,
    issueSummary = '',
    issueStatus = 'To Do'
  ): Promise<IssueMemoryState> {
    const existing = await this.getIssueState(issueKey);
    if (existing) return existing;
    return createBlankIssueState(issueKey, issueSummary, issueStatus);
  }

  async saveIssueState(rawState: IssueMemoryState): Promise<IssueMemoryState> {
    const projectKey = assertValidProjectKey(rawState.project_key);
    const issueKey = assertValidIssueKey(rawState.issue_key);
    const redacted = redactDeep(rawState);
    const state: IssueMemoryState = {
      ...redacted.value,
      project_key: projectKey,
      issue_key: issueKey,
      redaction_stats: {
        total_redactions:
          (rawState.redaction_stats?.total_redactions ?? 0) + redacted.redactionCount,
        last_redacted_types:
          redacted.redactedTypes.length > 0
            ? redacted.redactedTypes
            : rawState.redaction_stats?.last_redacted_types ?? []
      }
    };

    // Enforce < 240 KiB budget by offloading archival overflow if primary record approaches SOFT_KVS_VALUE_BYTES
    const extraWrites: Array<{ key: string; value: unknown }> = [];
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > SOFT_KVS_VALUE_BYTES) {
      const offloaded: MemoryAtom[] = [];
      const kept: MemoryAtom[] = [];
      for (const atom of state.atoms) {
        if (atom.status === 'SUPERSEDED' || atom.status === 'INVALIDATED') {
          offloaded.push(atom);
        } else {
          kept.push(atom);
        }
      }
      if (offloaded.length > 0) {
        state.atoms = kept;
        state.archival_count = (state.archival_count ?? 0) + offloaded.length;
        const chunkKey = issueArchivalChunkKey(projectKey, issueKey, state.archival_count);
        extraWrites.push({ key: chunkKey, value: offloaded.slice(-100) });
      }
      // Trim bounded history buffers if still over soft budget
      if (Buffer.byteLength(JSON.stringify(state), 'utf8') > SOFT_KVS_VALUE_BYTES) {
        state.processed_event_hashes = state.processed_event_hashes.slice(-32);
        state.checkpoints = state.checkpoints.slice(-25);
        state.shadow_verdicts = state.shadow_verdicts.slice(-15);
        state.reopen_autopsies = state.reopen_autopsies.slice(-10);
      }
      // Last-resort archival trim while keeping CORE and DO_NOT_RETRY guardrails intact
      while (
        Buffer.byteLength(JSON.stringify(state), 'utf8') > SOFT_KVS_VALUE_BYTES &&
        state.atoms.some((a) => a.status !== 'DO_NOT_RETRY' && a.tier !== 'CORE')
      ) {
        const idx = state.atoms.findIndex((a) => a.status !== 'DO_NOT_RETRY' && a.tier !== 'CORE');
        if (idx === -1) break;
        state.atoms.splice(idx, 1);
        state.archival_count += 1;
      }
    }

    const summary = buildIssueIndexSummary(state);
    await this.store.transactSetMany([
      ...extraWrites,
      { key: issueStateKey(projectKey, issueKey), value: state },
      { key: issueIndexKey(projectKey, issueKey), value: summary }
    ]);

    return state;
  }

  /**
   * Cooperative advisory lease via kvs.transact() + read-after-write verification.
   */
  async acquireCooperativeLease(
    issueKey: string,
    passport: AgentPassport,
    intent: string,
    ttlSeconds?: number,
    nowIso: string = new Date().toISOString()
  ): Promise<{ attempt: LeaseAttemptResult; state: IssueMemoryState }> {
    const validKey = assertValidIssueKey(issueKey);
    const projectKey = extractProjectKey(validKey);
    const state = await this.getOrCreateIssueState(validKey);

    const attempt = evaluateLeaseAcquisition(
      state.lease,
      validKey,
      passport,
      intent,
      state.clock,
      ttlSeconds,
      nowIso
    );

    if (attempt.status === 'CONFLICT') {
      return { attempt, state };
    }

    const nextState: IssueMemoryState = {
      ...state,
      lease: attempt.lease,
      updated_at: nowIso
    };
    const saved = await this.saveIssueState(nextState);

    // Read-after-write check to detect concurrent lease acquisition race
    const verify = await this.store.get<IssueMemoryState>(issueStateKey(projectKey, validKey));
    if (
      !verify?.lease ||
      verify.lease.token !== attempt.lease.token ||
      verify.lease.holder.session_id !== passport.session_id
    ) {
      const winner = verify?.lease ?? attempt.lease;
      return {
        attempt: {
          status: 'CONFLICT',
          lease: winner,
          conflict_holder: winner.holder,
          remaining_seconds: Math.max(
            0,
            Math.round((Date.parse(winner.expires_at) - Date.parse(nowIso)) / 1000)
          )
        },
        state: verify ?? saved
      };
    }

    return { attempt, state: verify };
  }

  async listProjectIssues(projectKey: string, limit = 100): Promise<IssueIndexSummary[]> {
    const validProject = assertValidProjectKey(projectKey);
    const rows = await this.store.queryBeginsWith<IssueIndexSummary>(
      issueIndexPrefix(validProject),
      limit
    );
    return rows
      .map((r) => r.value)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  async getConfluenceSpecMeta(pageId: string): Promise<ConfluenceSpecMeta | undefined> {
    return this.store.get<ConfluenceSpecMeta>(confluenceSpecKey(assertValidPageId(pageId)));
  }

  async saveConfluenceSpecMeta(meta: ConfluenceSpecMeta): Promise<ConfluenceSpecMeta> {
    const validId = assertValidPageId(meta.page_id);
    const sanitized = redactDeep({ ...meta, page_id: validId }).value;
    await this.store.set(confluenceSpecKey(validId), sanitized);
    return sanitized;
  }

  async deleteIssueState(issueKey: string): Promise<void> {
    const validKey = assertValidIssueKey(issueKey);
    const projectKey = extractProjectKey(validKey);
    await this.store.delete(issueStateKey(projectKey, validKey));
    await this.store.delete(issueIndexKey(projectKey, validKey));
  }
}
