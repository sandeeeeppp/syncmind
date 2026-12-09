import crypto from 'node:crypto';
import {
  createInitialClock,
  evaluateLeaseAcquisition,
  isLeaseExpired,
  maskLeaseToken,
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
export const DEFAULT_OCC_MAX_RETRIES = 6;

export class OptimisticLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OptimisticLockError';
  }
}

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
  transactCompareAndSet?(
    primaryKey: string,
    expectedRevision: number,
    items: Array<{ key: string; value: unknown }>
  ): Promise<void>;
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

  async transactCompareAndSet(
    primaryKey: string,
    expectedRevision: number,
    items: Array<{ key: string; value: unknown }>
  ): Promise<void> {
    for (const item of items) {
      assertWithinKvsBudget(item.key, item.value);
    }
    const { kvs } = await this.getKvs();
    const lockKey = `sm:lock:${primaryKey}`;
    const lockOwner = crypto.randomBytes(8).toString('hex');

    const tryDeleteOwnedLock = async (ownerId?: string): Promise<boolean> => {
      if (!ownerId) return false;
      const reapKey = `sm:lock-reap:${primaryKey}:${ownerId}`;
      try {
        await kvs.set(
          reapKey,
          { by: lockOwner },
          { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 1, unit: 'MINUTES' } }
        );
      } catch {
        // Another contender or the lock owner already claimed deletion rights for `ownerId`
        return false;
      }
      await kvs.delete(lockKey);
      return true;
    };

    try {
      await kvs.set(
        lockKey,
        { owner: lockOwner, expiresAt: Date.now() + 10_000 },
        { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 1, unit: 'MINUTES' } }
      );
    } catch (err) {
      const e = err as { code?: string; message?: string; responseDetails?: { status?: number } };
      const status = e?.responseDetails?.status;
      const codeStr = String(e?.code ?? '');
      const msgStr = String(e?.message ?? '');
      let existingLock: { owner?: string; expiresAt?: number } | undefined;
      try {
        existingLock = await kvs.get<{ owner?: string; expiresAt?: number }>(lockKey);
      } catch {
        // Ignore probe errors
      }
      const isLockContention =
        status === 409 ||
        status === 412 ||
        /exist|already|conflict|condition/i.test(`${codeStr} ${msgStr}`) ||
        (status === 400 && Boolean(existingLock));
      if (!isLockContention) {
        throw err;
      }
      try {
        if (
          existingLock?.owner &&
          typeof existingLock.expiresAt === 'number' &&
          Date.now() > existingLock.expiresAt
        ) {
          await tryDeleteOwnedLock(existingLock.owner);
        }
      } catch {
        // Ignore stale-lock cleanup errors
      }
      throw new OptimisticLockError(
        `Concurrent write lock active on "${primaryKey}" (${codeStr || status || 'conflict'}).`
      );
    }

    try {
      const latest = await kvs.get<{ revision?: number }>(primaryKey);
      const actualRev = latest?.revision ?? 0;
      if ((latest && actualRev !== expectedRevision) || (!latest && expectedRevision !== 0)) {
        throw new OptimisticLockError(
          `Optimistic lock collision on "${primaryKey}" (expected revision ${expectedRevision}, actual ${actualRev}).`
        );
      }
      const currentLock = await kvs.get<{ owner?: string; expiresAt?: number }>(lockKey);
      if (
        currentLock?.owner !== lockOwner ||
        (typeof currentLock.expiresAt === 'number' && Date.now() > currentLock.expiresAt)
      ) {
        throw new OptimisticLockError(
          `Write lock on "${primaryKey}" expired or was preempted before commit.`
        );
      }
      await this.transactSetMany(items);
    } finally {
      try {
        const currentLock = await kvs.get<{ owner?: string }>(lockKey);
        if (currentLock?.owner === lockOwner) {
          await tryDeleteOwnedLock(lockOwner);
        }
      } catch {
        // TTL guarantees cleanup even if delete fails
      }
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

  async transactCompareAndSet(
    primaryKey: string,
    expectedRevision: number,
    items: Array<{ key: string; value: unknown }>
  ): Promise<void> {
    // Synchronous check + serialization before mutating map guarantees atomicity across concurrent coroutines
    const existingRaw = this.map.get(primaryKey);
    const currentRev = existingRaw
      ? Number((JSON.parse(existingRaw) as { revision?: number }).revision ?? 0)
      : 0;
    if (currentRev !== expectedRevision) {
      throw new OptimisticLockError(
        `Optimistic lock collision on "${primaryKey}" (expected revision ${expectedRevision}, actual ${currentRev}).`
      );
    }
    const serializedPairs: Array<[string, string]> = items.map((item) => [
      item.key,
      assertWithinKvsBudget(item.key, item.value)
    ]);
    for (const [k, s] of serializedPairs) {
      this.map.set(k, s);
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

export function jsonByteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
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

function packArchivalChunks(
  projectKey: string,
  issueKey: string,
  atomsToOffload: MemoryAtom[],
  baseArchivalCount: number
): Array<{ key: string; value: MemoryAtom[] }> {
  if (atomsToOffload.length === 0) return [];
  const chunks: Array<{ key: string; value: MemoryAtom[] }> = [];
  let current: MemoryAtom[] = [];
  let currentBytes = 2; // '[]'
  let offset = 0;

  for (const rawAtom of atomsToOffload) {
    let atom: MemoryAtom = { ...rawAtom };
    let atomBytes = jsonByteSize(atom);
    if (atomBytes > SOFT_KVS_VALUE_BYTES - 256) {
      atom = {
        ...atom,
        symbol: String(atom.symbol ?? '').slice(0, 512),
        scope: String(atom.scope ?? '').slice(0, 512),
        tokens: [],
        statement: atom.statement.slice(0, 4096),
        attempt_signature: atom.attempt_signature?.slice(0, 512),
        failure_reason: atom.failure_reason?.slice(0, 2048)
      };
      atomBytes = jsonByteSize(atom);
    }
    if (current.length > 0 && currentBytes + atomBytes + 1 > SOFT_KVS_VALUE_BYTES) {
      offset += current.length;
      chunks.push({
        key: issueArchivalChunkKey(projectKey, issueKey, baseArchivalCount + offset),
        value: current
      });
      current = [];
      currentBytes = 2;
      if (chunks.length >= 20) break;
    }
    current.push(atom);
    currentBytes += atomBytes + 1;
  }

  if (current.length > 0 && chunks.length < 20) {
    offset += current.length;
    chunks.push({
      key: issueArchivalChunkKey(projectKey, issueKey, baseArchivalCount + offset),
      value: current
    });
  }

  return chunks;
}

function enforceIssueStateBudget(
  state: IssueMemoryState,
  projectKey: string,
  issueKey: string
): Array<{ key: string; value: unknown }> {
  if (jsonByteSize(state) <= SOFT_KVS_VALUE_BYTES) {
    return [];
  }

  const offloadedPool: MemoryAtom[] = [];
  const initialArchivalCount = state.archival_count ?? 0;

  // Stage 1: Offload SUPERSEDED and INVALIDATED atoms
  const keptStage1: MemoryAtom[] = [];
  for (const atom of state.atoms) {
    if (atom.status === 'SUPERSEDED' || atom.status === 'INVALIDATED') {
      offloadedPool.push(atom);
      state.archival_count = (state.archival_count ?? 0) + 1;
    } else {
      keptStage1.push(atom);
    }
  }
  state.atoms = keptStage1;

  // Stage 2: Compact bounded history buffers
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.processed_event_hashes = state.processed_event_hashes.slice(-32);
    state.shadow_verdicts = state.shadow_verdicts.slice(-10).map((sv) => ({
      ...sv,
      ac_matrix: sv.ac_matrix?.slice(0, 20) ?? [],
      summary: String(sv.summary ?? '').slice(0, 512)
    }));
    state.reopen_autopsies = state.reopen_autopsies.slice(-8);

    // Drop resolved drift flags first, keeping unresolved ones
    const unresolvedFlags = state.drift_flags.filter((f) => !f.resolved);
    const resolvedFlags = state.drift_flags.filter((f) => f.resolved);
    if (resolvedFlags.length > 8) {
      state.drift_flags = [...unresolvedFlags, ...resolvedFlags.slice(-8)];
    }
    if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
      state.drift_flags = state.drift_flags.slice(-16).map((f) => ({
        ...f,
        reason: String(f.reason ?? '').slice(0, 512)
      }));
    }

    // Compact checkpoints progressively (reconciliations -> summaries/next_step -> count)
    if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
      state.checkpoints = state.checkpoints.slice(-25).map((cp, idx, arr) => ({
        ...cp,
        reconciliations: idx >= arr.length - 5 ? cp.reconciliations.slice(-12) : [],
        summary: String(cp.summary ?? '').slice(0, 1000),
        next_step: String(cp.next_step ?? '').slice(0, 400),
        files_touched: (cp.files_touched ?? []).slice(0, 20).map((f) => String(f).slice(0, 200))
      }));
    }
    for (const keepCount of [10, 5, 2, 1]) {
      if (jsonByteSize(state) <= SOFT_KVS_VALUE_BYTES) break;
      state.checkpoints = state.checkpoints.slice(-keepCount);
    }
  }

  // Stage 3: Prune oldest active ARCHIVAL atoms (NEVER touch DO_NOT_RETRY)
  while (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    const idx = state.atoms.findIndex(
      (a) => a.status !== 'DO_NOT_RETRY' && a.tier !== 'CORE'
    );
    if (idx === -1) break;
    const [removed] = state.atoms.splice(idx, 1);
    offloadedPool.push(removed);
    state.archival_count = (state.archival_count ?? 0) + 1;
  }

  // Stage 4: Trim excess neighbors & compact/dedupe evidence (regardless of array length!)
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.neighbors = [
      ...state.neighbors.filter((n) => n.hop === 1).slice(0, 8),
      ...state.neighbors.filter((n) => n.hop === 2).slice(0, 4)
    ].map((n) => ({
      ...n,
      title: String(n.title ?? '').slice(0, 160),
      summary: n.summary ? String(n.summary).slice(0, 200) : undefined
    }));
    if (state.evidence.length > 0) {
      const latestByAc = new Map<string, (typeof state.evidence)[number]>();
      for (const ev of state.evidence) {
        latestByAc.set(String(ev.ac_id ?? '').toUpperCase(), {
          ...ev,
          claim: String(ev.claim ?? '').slice(0, 512),
          artifact_ref: String(ev.artifact_ref ?? '').slice(0, 256),
          test_command: ev.test_command ? String(ev.test_command).slice(0, 200) : undefined
        });
      }
      state.evidence = Array.from(latestByAc.values());
    }
  }

  // Stage 5: Prune oldest non-DO_NOT_RETRY CORE atoms if still over soft budget (NEVER touch DO_NOT_RETRY)
  while (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    const idx = state.atoms.findIndex((a) => a.status !== 'DO_NOT_RETRY');
    if (idx === -1) break;
    const [removed] = state.atoms.splice(idx, 1);
    offloadedPool.push(removed);
    state.archival_count = (state.archival_count ?? 0) + 1;
  }

  // Stage 6: Aggressively compact ALL non-DO_NOT_RETRY fields before touching DO_NOT_RETRY entries
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.atoms = state.atoms.map((a) => ({ ...a, tokens: [] }));
    state.shadow_verdicts = state.shadow_verdicts.slice(-1).map((sv) => ({
      ...sv,
      ac_matrix: [],
      summary: String(sv.summary ?? '').slice(0, 256)
    }));
    state.reopen_autopsies = state.reopen_autopsies.slice(-1);
    state.checkpoints = state.checkpoints.slice(-1).map((cp) => ({
      ...cp,
      reconciliations: [],
      summary: String(cp.summary ?? '').slice(0, 256),
      next_step: String(cp.next_step ?? '').slice(0, 160),
      files_touched: (cp.files_touched ?? []).slice(0, 5)
    }));
    state.drift_flags = state.drift_flags.slice(-6).map((f) => ({
      ...f,
      reason: String(f.reason ?? '').slice(0, 200)
    }));
    state.evidence = state.evidence.slice(-24).map((ev) => ({
      ...ev,
      claim: String(ev.claim ?? '').slice(0, 160),
      artifact_ref: String(ev.artifact_ref ?? '').slice(0, 128),
      test_command: undefined
    }));
    if (state.last_receipt) {
      state.last_receipt = {
        ...state.last_receipt,
        summary: String(state.last_receipt.summary ?? '').slice(0, 256),
        ac_matrix: state.last_receipt.ac_matrix.slice(0, 25).map((row) => ({
          ...row,
          requirement: String(row.requirement ?? '').slice(0, 128),
          evidence_refs: row.evidence_refs.slice(0, 2).map((r) => String(r).slice(0, 128))
        }))
      };
    }
    state.acceptance_criteria = state.acceptance_criteria.slice(0, 30).map((ac) => ({
      ...ac,
      id: String(ac.id ?? '').slice(0, 64),
      text: String(ac.text ?? '').slice(0, 256)
    }));
    state.confluence_adr_refs = state.confluence_adr_refs.slice(-8).map((c) => ({
      ...c,
      title: c.title ? String(c.title).slice(0, 160) : c.title,
      linked_issues: (c.linked_issues ?? []).slice(-20).map((k) => String(k).slice(0, 40))
    }));
    state.issue_summary = String(state.issue_summary ?? '').slice(0, 512);
  }

  // Stage 6b: Drop secondary logs completely if still over soft budget while preserving ALL DO_NOT_RETRY
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.shadow_verdicts = [];
    state.reopen_autopsies = [];
    state.checkpoints = [];
    state.neighbors = [];
    state.confluence_adr_refs = state.confluence_adr_refs.slice(-4).map((c) => ({
      ...c,
      title: c.title ? String(c.title).slice(0, 128) : c.title,
      linked_issues: (c.linked_issues ?? []).slice(-8)
    }));
    state.evidence = state.evidence.slice(-10).map((ev) => ({
      ...ev,
      ac_id: String(ev.ac_id ?? '').slice(0, 32),
      claim: String(ev.claim ?? '').slice(0, 64),
      artifact_ref: String(ev.artifact_ref ?? '').slice(0, 64),
      passport: undefined
    }));
    if (state.last_receipt) {
      state.last_receipt = {
        ...state.last_receipt,
        ac_matrix: []
      };
    }
    state.drift_flags = state.drift_flags.slice(-4);
  }

  // Stage 6c: Clear remaining non-atom metadata before ever offloading DO_NOT_RETRY entries
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.confluence_adr_refs = [];
    state.evidence = [];
    state.drift_flags = [];
    state.acceptance_criteria = [];
    state.last_receipt = null;
    state.processed_event_hashes = [];
  }

  // Stage 7: Only if DO_NOT_RETRY entries themselves still exceed budget, compact oversized fields first, then offload oldest
  if (jsonByteSize(state) > SOFT_KVS_VALUE_BYTES) {
    state.atoms = state.atoms.map((a) => ({
      ...a,
      symbol: String(a.symbol ?? '').slice(0, 512),
      scope: String(a.scope ?? '').slice(0, 512),
      tokens: [],
      statement: a.statement.slice(0, 1024),
      attempt_signature: a.attempt_signature?.slice(0, 512),
      failure_reason: a.failure_reason?.slice(0, 1024)
    }));
  }
  while (jsonByteSize(state) > MAX_KVS_VALUE_BYTES && state.atoms.length > 0) {
    const shifted = state.atoms.shift();
    if (shifted) {
      offloadedPool.push(shifted);
      state.archival_count = (state.archival_count ?? 0) + 1;
    }
  }

  return packArchivalChunks(projectKey, issueKey, offloadedPool, initialArchivalCount);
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
    confluence_page_ids: state.confluence_adr_refs.slice(0, 16).map((c) => c.page_id),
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
    revision: 0,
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

  private async commitIssueState(
    rawState: IssueMemoryState,
    expectedRevision?: number
  ): Promise<IssueMemoryState> {
    const projectKey = assertValidProjectKey(rawState.project_key);
    const issueKey = assertValidIssueKey(rawState.issue_key);
    const stateKey = issueStateKey(projectKey, issueKey);
    const writeId = crypto.randomBytes(8).toString('hex');

    if (expectedRevision !== undefined && !this.store.transactCompareAndSet) {
      const latest = await this.store.get<IssueMemoryState>(stateKey);
      const actualRev = latest?.revision ?? 0;
      if (latest && actualRev !== expectedRevision) {
        throw new OptimisticLockError(
          `Optimistic lock collision on "${issueKey}" (expected revision ${expectedRevision}, actual ${actualRev}).`
        );
      }
    }

    const baseRev = expectedRevision ?? rawState.revision ?? 0;
    const redacted = redactDeep(rawState);
    const state: IssueMemoryState = {
      ...redacted.value,
      revision: baseRev + 1,
      last_write_id: writeId,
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

    const extraWrites = enforceIssueStateBudget(state, projectKey, issueKey);
    const summary = buildIssueIndexSummary(state);
    const items: Array<{ key: string; value: unknown }> = [
      ...extraWrites,
      { key: stateKey, value: state },
      { key: issueIndexKey(projectKey, issueKey), value: summary }
    ];

    if (expectedRevision !== undefined && this.store.transactCompareAndSet) {
      await this.store.transactCompareAndSet(stateKey, expectedRevision, items);
      return state;
    }

    await this.store.transactSetMany(items);

    // Post-write verification to detect concurrent write collisions on non-CAS stores
    if (expectedRevision !== undefined) {
      const verify = await this.store.get<IssueMemoryState>(stateKey);
      if (verify && verify.last_write_id && verify.last_write_id !== writeId) {
        throw new OptimisticLockError(
          `Concurrent write collision detected after commit on "${issueKey}".`
        );
      }
    }

    return state;
  }

  async saveIssueState(rawState: IssueMemoryState): Promise<IssueMemoryState> {
    return this.commitIssueState(rawState, undefined);
  }

  /**
   * Optimistic concurrency read-modify-write helper with bounded retries on write collision.
   */
  async updateIssueState<T = void>(
    issueKey: string,
    mutator: (
      current: IssueMemoryState,
      meta: { isNew: boolean }
    ) =>
      | Promise<{ commit: false; result: T } | { commit: true; nextState: IssueMemoryState; result: T }>
      | { commit: false; result: T }
      | { commit: true; nextState: IssueMemoryState; result: T },
    options: {
      defaultSummary?: string;
      defaultStatus?: string;
      maxRetries?: number;
    } = {}
  ): Promise<{ state: IssueMemoryState; result: T; written: boolean; retries: number }> {
    const validKey = assertValidIssueKey(issueKey);
    const maxRetries = Math.max(0, Math.min(10, options.maxRetries ?? DEFAULT_OCC_MAX_RETRIES));

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const existing = await this.getIssueState(validKey);
      const expectedRevision = existing?.revision ?? 0;
      const baseState = existing
        ? (JSON.parse(JSON.stringify(existing)) as IssueMemoryState)
        : createBlankIssueState(validKey, options.defaultSummary ?? '', options.defaultStatus ?? 'To Do');

      const decision = await mutator(baseState, { isNew: !existing });
      if (!decision.commit) {
        return { state: baseState, result: decision.result, written: false, retries: attempt };
      }

      try {
        const saved = await this.commitIssueState(decision.nextState, expectedRevision);
        return { state: saved, result: decision.result, written: true, retries: attempt };
      } catch (err) {
        if (err instanceof OptimisticLockError && attempt < maxRetries) {
          // Exponential jittered backoff on contention
          const jitterMs = 15 + Math.min(200, attempt * 25) + Math.floor(Math.random() * 20);
          await new Promise((r) => setTimeout(r, jitterMs));
          continue;
        }
        throw err;
      }
    }

    throw new OptimisticLockError(`Exceeded max retries (${maxRetries}) updating "${validKey}".`);
  }

  /**
   * Cooperative advisory lease via optimistic revision check + read-after-write verification.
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

    const { state: saved, result: attempt } = await this.updateIssueState<LeaseAttemptResult>(
      validKey,
      (state) => {
        const evalAttempt = evaluateLeaseAcquisition(
          state.lease,
          validKey,
          passport,
          intent,
          state.clock,
          ttlSeconds,
          nowIso
        );
        if (evalAttempt.status === 'CONFLICT') {
          return { commit: false, result: evalAttempt };
        }
        return {
          commit: true,
          nextState: {
            ...state,
            lease: evalAttempt.lease,
            updated_at: nowIso
          },
          result: evalAttempt
        };
      }
    );

    if (attempt.status === 'CONFLICT') {
      return { attempt, state: saved };
    }

    // Read-after-write check to detect concurrent lease hijack in non-CAS stores
    const verify = await this.store.get<IssueMemoryState>(issueStateKey(projectKey, validKey));
    if (
      verify &&
      (!verify.lease ||
        verify.lease.token !== attempt.lease.token ||
        verify.lease.holder.session_id !== passport.session_id)
    ) {
      const winner = verify.lease ?? attempt.lease;
      return {
        attempt: {
          status: 'CONFLICT',
          lease: maskLeaseToken(winner)!,
          conflict_holder: winner.holder,
          remaining_seconds: Math.max(
            0,
            Math.round((Date.parse(winner.expires_at) - Date.parse(nowIso)) / 1000)
          )
        },
        state: verify
      };
    }

    return { attempt, state: verify ?? saved };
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
