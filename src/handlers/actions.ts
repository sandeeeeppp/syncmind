import type { AgentPassport, AuditVerdict, EvidenceItem, IncomingAtomInput, LensFormat, RoleLens, VectorClock } from '../kernel';
import { SyncMindService } from '../service/syncmind-service';

const defaultService = new SyncMindService();

function unwrapPayload(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const rec = raw as Record<string, unknown>;
  if (rec.payload && typeof rec.payload === 'object' && !Array.isArray(rec.payload)) {
    return rec.payload as Record<string, unknown>;
  }
  return rec;
}

function parseJsonField<T>(val: unknown, fallback: T): T {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function extractPassport(p: Record<string, unknown>, context?: Record<string, unknown>): Partial<AgentPassport> {
  const nestedObj =
    p.passport && typeof p.passport === 'object' && !Array.isArray(p.passport)
      ? (p.passport as Record<string, unknown>)
      : {};
  const parsed = parseJsonField<Record<string, unknown>>(p.passportJson, {});
  const merged = { ...parsed, ...nestedObj };
  return {
    client: String(p.client ?? merged.client ?? 'rovo-mcp-client'),
    model: String(p.model ?? merged.model ?? 'agent-model'),
    session_id: String(
      p.sessionId ??
        p.session_id ??
        merged.session_id ??
        merged.sessionId ??
        context?.accountId ??
        'mcp-session'
    )
  };
}

function extractClock(p: Record<string, unknown>): Partial<VectorClock> | undefined {
  if (p.observedClock && typeof p.observedClock === 'object' && !Array.isArray(p.observedClock)) {
    return p.observedClock as Partial<VectorClock>;
  }
  if (typeof p.observedClock === 'string') {
    const parsedDirect = parseJsonField<Partial<VectorClock> | null>(p.observedClock, null);
    if (parsedDirect && typeof parsedDirect === 'object') return parsedDirect;
  }
  const parsed = parseJsonField<Partial<VectorClock> | null>(p.observedClockJson, null);
  if (parsed && typeof parsed === 'object') return parsed;
  if (p.clockJ !== undefined || p.clockC !== undefined || p.clockA !== undefined) {
    return {
      J: Number(p.clockJ ?? 0),
      C: Number(p.clockC ?? 0),
      A: Number(p.clockA ?? 0)
    };
  }
  return undefined;
}

export async function preflightAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const roleRaw = String(p.role ?? 'implementer') as RoleLens;
  const role: RoleLens = ['implementer', 'model_handoff', 'human_reviewer', 'pm_drift'].includes(roleRaw)
    ? roleRaw
    : 'implementer';
  const formatRaw = String(p.format ?? 'json') as LensFormat;
  const format: LensFormat = formatRaw === 'toon' ? 'toon' : 'json';

  return service.preflight(
    {
      issueKey: String(p.issueKey ?? ''),
      role,
      format,
      query: typeof p.query === 'string' ? p.query : undefined,
      tokenBudget: p.tokenBudget !== undefined ? Number(p.tokenBudget) : undefined,
      page: p.page !== undefined ? Number(p.page) : undefined,
      pageSize: p.pageSize !== undefined ? Number(p.pageSize) : undefined,
      passport: extractPassport(p, context),
      hydrateRemote: p.hydrateRemote !== false
    },
    { requireUserAuth: true }
  );
}

export async function acquireLeaseAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  return service.acquireLease(
    {
      issueKey: String(p.issueKey ?? ''),
      intent: String(p.intent ?? 'active-implementation'),
      ttlSeconds: p.ttlSeconds !== undefined ? Number(p.ttlSeconds) : undefined,
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}

export async function checkpointAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const filesTouched = Array.isArray(p.filesTouched)
    ? p.filesTouched.map(String)
    : parseJsonField<string[]>(p.filesTouchedJson, []);
  const atoms = Array.isArray(p.atoms)
    ? (p.atoms as IncomingAtomInput[])
    : parseJsonField<IncomingAtomInput[]>(p.atomsJson, []);

  return service.checkpoint(
    {
      issueKey: String(p.issueKey ?? ''),
      summary: String(p.summary ?? ''),
      filesTouched,
      nextStep: String(p.nextStep ?? 'Continue verification'),
      atoms,
      observedClock: extractClock(p),
      leaseToken: typeof p.leaseToken === 'string' ? p.leaseToken : undefined,
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}

export async function submitEvidenceAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const evidence = Array.isArray(p.evidence)
    ? (p.evidence as EvidenceItem[])
    : parseJsonField<EvidenceItem[]>(p.evidenceJson, []);

  return service.submitEvidence(
    {
      issueKey: String(p.issueKey ?? ''),
      evidence,
      observedClock: extractClock(p),
      leaseToken: typeof p.leaseToken === 'string' ? p.leaseToken : undefined,
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}

export async function resolveLoopAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const outcomeRaw = String(p.outcome ?? 'COMPLETED').toUpperCase();
  const outcome = (['COMPLETED', 'HANDOFF', 'BLOCKED'].includes(outcomeRaw)
    ? outcomeRaw
    : 'COMPLETED') as 'COMPLETED' | 'HANDOFF' | 'BLOCKED';

  return service.resolveLoop(
    {
      issueKey: String(p.issueKey ?? ''),
      resolutionSummary: String(p.resolutionSummary ?? 'Loop resolved'),
      outcome,
      releaseLease: p.releaseLease !== false,
      leaseToken: typeof p.leaseToken === 'string' ? p.leaseToken : undefined,
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}

export async function writeVerdictAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const verdictRaw = String(p.verdict ?? 'DRIFT').toUpperCase();
  const verdict: AuditVerdict = ['PASS', 'DRIFT', 'BLOCKED'].includes(verdictRaw)
    ? (verdictRaw as AuditVerdict)
    : 'DRIFT';

  return service.writeShadowVerdict(
    {
      issueKey: String(p.issueKey ?? ''),
      verdict,
      rationale: String(p.rationale ?? 'Shadow review audit verdict recorded'),
      observedClock: extractClock(p),
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}

export async function flagDriftAction(
  rawPayload: unknown,
  context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  const p = unwrapPayload(rawPayload);
  const sevRaw = String(p.severity ?? 'MEDIUM').toUpperCase();
  const severity = (['LOW', 'MEDIUM', 'HIGH'].includes(sevRaw) ? sevRaw : 'MEDIUM') as
    | 'LOW'
    | 'MEDIUM'
    | 'HIGH';

  return service.flagDrift(
    {
      issueKey: String(p.issueKey ?? ''),
      reason: String(p.reason ?? 'Specification drift detected'),
      severity,
      passport: extractPassport(p, context)
    },
    { requireUserAuth: true }
  );
}
