import type { AgentPassport, AuditVerdict, EvidenceItem, IncomingAtomInput, LensFormat, RoleLens, VectorClock } from '../kernel';
import { SyncMindService } from '../service/syncmind-service';

const defaultService = new SyncMindService();

export class InvalidPayloadError extends Error {
  constructor(
    public readonly field: string,
    message: string
  ) {
    super(message);
    this.name = 'InvalidPayloadError';
  }
}

type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; field: string; reason: string };

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = /^```(?:json|JSON)?\s*\r?\n?([\s\S]*?)\r?\n?```\s*$/.exec(trimmed);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function stripTrailingCommas(text: string): string {
  // Remove trailing commas immediately before closing } or ] outside double-quoted strings
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function parseSloppyJson(raw: unknown, fieldName: string): ParseResult<unknown> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'string') {
    return { ok: true, value: raw };
  }
  let cur: unknown = raw.trim();
  if (cur === '') {
    return { ok: true, value: undefined };
  }

  for (let depth = 0; depth < 4 && typeof cur === 'string'; depth++) {
    const candidate = stripCodeFences(cur);
    try {
      cur = JSON.parse(candidate);
    } catch {
      const repaired = stripTrailingCommas(candidate);
      try {
        cur = JSON.parse(repaired);
      } catch (err) {
        return {
          ok: false,
          field: fieldName,
          reason: `Malformed JSON in "${fieldName}": ${err instanceof Error ? err.message : String(err)}`
        };
      }
    }
  }
  return { ok: true, value: cur };
}

function unwrapPayload(raw: unknown): Record<string, unknown> {
  let root = raw;
  if (typeof root === 'string') {
    const parsed = parseSloppyJson(root, 'payload');
    root = parsed.ok ? parsed.value : {};
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return {};
  const rec = root as Record<string, unknown>;
  if (rec.payload !== undefined) {
    const inner = typeof rec.payload === 'string'
      ? parseSloppyJson(rec.payload, 'payload')
      : { ok: true as const, value: rec.payload };
    if (inner.ok && inner.value && typeof inner.value === 'object' && !Array.isArray(inner.value)) {
      return inner.value as Record<string, unknown>;
    }
  }
  return rec;
}

function parseBooleanFlag(val: unknown, defaultValue: boolean): boolean {
  if (val === undefined || val === null || val === '') return defaultValue;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (norm === 'false' || norm === '0' || norm === 'no' || norm === 'off') return false;
    if (norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on') return true;
  }
  return defaultValue;
}

function parseFiniteInt(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

function extractPassport(p: Record<string, unknown>, context?: Record<string, unknown>): Partial<AgentPassport> {
  const nestedObj =
    p.passport && typeof p.passport === 'object' && !Array.isArray(p.passport)
      ? (p.passport as Record<string, unknown>)
      : {};
  const parsedRes = parseSloppyJson(p.passportJson, 'passportJson');
  const parsed =
    parsedRes.ok && parsedRes.value && typeof parsedRes.value === 'object' && !Array.isArray(parsedRes.value)
      ? (parsedRes.value as Record<string, unknown>)
      : {};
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

function extractClock(p: Record<string, unknown>): ParseResult<Partial<VectorClock> | undefined> {
  const rawCandidate =
    p.observedClock !== undefined && p.observedClock !== ''
      ? { val: p.observedClock, field: 'observedClock' }
      : p.observedClockJson !== undefined && p.observedClockJson !== ''
        ? { val: p.observedClockJson, field: 'observedClockJson' }
        : null;

  if (rawCandidate) {
    const parsed = parseSloppyJson(rawCandidate.val, rawCandidate.field);
    if (!parsed.ok) return parsed;
    if (parsed.value === undefined) return { ok: true, value: undefined };
    if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      return {
        ok: false,
        field: rawCandidate.field,
        reason: `Expected JSON object {J, C, A} for "${rawCandidate.field}".`
      };
    }
    const rawObj = parsed.value as Record<string, unknown>;
    const clockObj =
      rawObj.clock && typeof rawObj.clock === 'object' && !Array.isArray(rawObj.clock)
        ? (rawObj.clock as Record<string, unknown>)
        : rawObj;
    const jVal = clockObj.J !== undefined ? Number(clockObj.J) : 0;
    const cVal = clockObj.C !== undefined ? Number(clockObj.C) : 0;
    const aVal = clockObj.A !== undefined ? Number(clockObj.A) : 0;
    if (!Number.isFinite(jVal) || !Number.isFinite(cVal) || !Number.isFinite(aVal)) {
      return {
        ok: false,
        field: rawCandidate.field,
        reason: `Clock fields J, C, A in "${rawCandidate.field}" must be finite numbers.`
      };
    }
    return {
      ok: true,
      value: { J: jVal, C: cVal, A: aVal }
    };
  }

  if (p.clockJ !== undefined || p.clockC !== undefined || p.clockA !== undefined) {
    const jVal = Number(p.clockJ ?? 0);
    const cVal = Number(p.clockC ?? 0);
    const aVal = Number(p.clockA ?? 0);
    if (!Number.isFinite(jVal) || !Number.isFinite(cVal) || !Number.isFinite(aVal)) {
      return {
        ok: false,
        field: 'clockJ/C/A',
        reason: 'Clock fields clockJ, clockC, clockA must be finite numbers.'
      };
    }
    return { ok: true, value: { J: jVal, C: cVal, A: aVal } };
  }

  return { ok: true, value: undefined };
}

function parseFilesTouched(p: Record<string, unknown>): ParseResult<string[]> {
  const hasPrimary = p.filesTouched !== undefined && p.filesTouched !== null && p.filesTouched !== '';
  const hasJson = p.filesTouchedJson !== undefined && p.filesTouchedJson !== null && p.filesTouchedJson !== '';
  if (!hasPrimary && !hasJson) return { ok: true, value: [] };

  const rawVal = hasPrimary ? p.filesTouched : p.filesTouchedJson;
  const fieldName = hasPrimary ? 'filesTouched' : 'filesTouchedJson';

  if (typeof rawVal === 'string') {
    const trimmed = stripCodeFences(rawVal);
    if (!trimmed) return { ok: true, value: [] };
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{') && !trimmed.startsWith('"')) {
      return {
        ok: true,
        value: trimmed.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)
      };
    }
  }

  const parsed = parseSloppyJson(rawVal, fieldName);
  if (!parsed.ok) return parsed;
  const val = parsed.value;
  if (val === undefined) return { ok: true, value: [] };
  if (typeof val === 'string') {
    return { ok: true, value: val.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean) };
  }
  if (Array.isArray(val)) {
    const out: string[] = [];
    for (const item of val) {
      if (typeof item === 'string') {
        const s = item.trim();
        if (s.startsWith('[')) {
          const inner = parseSloppyJson(s, fieldName);
          if (inner.ok && Array.isArray(inner.value)) {
            out.push(...inner.value.map((x) => String(x).trim()).filter(Boolean));
            continue;
          }
        }
        if (s) out.push(s);
      } else if (item !== null && item !== undefined) {
        out.push(String(item));
      }
    }
    return { ok: true, value: out };
  }
  if (typeof val === 'object' && val !== null) {
    const rec = val as Record<string, unknown>;
    const nested = rec.filesTouched ?? rec.files;
    if (Array.isArray(nested)) {
      return { ok: true, value: nested.map((x) => String(x).trim()).filter(Boolean) };
    }
  }
  return { ok: false, field: fieldName, reason: `Expected string array for "${fieldName}".` };
}

function parseAtomsList(p: Record<string, unknown>): ParseResult<IncomingAtomInput[]> {
  const hasPrimary = p.atoms !== undefined && p.atoms !== null && p.atoms !== '';
  const hasJson = p.atomsJson !== undefined && p.atomsJson !== null && p.atomsJson !== '';
  if (!hasPrimary && !hasJson) return { ok: true, value: [] };

  const rawVal = hasPrimary ? p.atoms : p.atomsJson;
  const fieldName = hasPrimary ? 'atoms' : 'atomsJson';
  const parsed = parseSloppyJson(rawVal, fieldName);
  if (!parsed.ok) return parsed;
  const val = parsed.value;
  if (val === undefined) return { ok: true, value: [] };

  let rawItems: unknown[];
  if (Array.isArray(val)) {
    rawItems = val;
  } else if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.atoms)) {
      rawItems = rec.atoms;
    } else if (rec.kind !== undefined || rec.statement !== undefined || rec.symbol !== undefined) {
      rawItems = [rec];
    } else {
      return { ok: false, field: fieldName, reason: `Expected array of memory atoms in "${fieldName}".` };
    }
  } else {
    return { ok: false, field: fieldName, reason: `Expected array of memory atoms in "${fieldName}".` };
  }

  const normalized: IncomingAtomInput[] = [];
  for (const item of rawItems) {
    let obj = item;
    if (typeof obj === 'string') {
      const inner = parseSloppyJson(obj, fieldName);
      if (!inner.ok) return inner;
      obj = inner.value;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    normalized.push(obj as IncomingAtomInput);
  }

  if (rawItems.length > 0 && normalized.length === 0) {
    return { ok: false, field: fieldName, reason: `No valid atom objects found in "${fieldName}".` };
  }

  return { ok: true, value: normalized };
}

function parseEvidenceList(p: Record<string, unknown>): ParseResult<EvidenceItem[]> {
  const hasPrimary = p.evidence !== undefined && p.evidence !== null && p.evidence !== '';
  const hasJson = p.evidenceJson !== undefined && p.evidenceJson !== null && p.evidenceJson !== '';
  if (!hasPrimary && !hasJson) return { ok: true, value: [] };

  const rawVal = hasPrimary ? p.evidence : p.evidenceJson;
  const fieldName = hasPrimary ? 'evidence' : 'evidenceJson';
  const parsed = parseSloppyJson(rawVal, fieldName);
  if (!parsed.ok) return parsed;
  const val = parsed.value;
  if (val === undefined) return { ok: true, value: [] };

  let rawItems: unknown[];
  if (Array.isArray(val)) {
    rawItems = val;
  } else if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.evidence)) {
      rawItems = rec.evidence;
    } else if (rec.ac_id !== undefined || rec.acId !== undefined) {
      rawItems = [rec];
    } else {
      return { ok: false, field: fieldName, reason: `Expected array of evidence items in "${fieldName}".` };
    }
  } else {
    return { ok: false, field: fieldName, reason: `Expected array of evidence items in "${fieldName}".` };
  }

  const normalized: EvidenceItem[] = [];
  for (const item of rawItems) {
    let obj = item;
    if (typeof obj === 'string') {
      const inner = parseSloppyJson(obj, fieldName);
      if (!inner.ok) return inner;
      obj = inner.value;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    const rec = obj as Record<string, unknown>;
    const acId = String(rec.ac_id ?? rec.acId ?? '').trim();
    if (!acId) continue;
    const rawConf = rec.confidence !== undefined ? Number(rec.confidence) : undefined;
    const rawResult = rec.test_result !== undefined ? String(rec.test_result).trim().toUpperCase() : undefined;
    const testResult =
      rawResult === 'PASS' || rawResult === 'FAIL' || rawResult === 'SKIPPED' ? rawResult : undefined;

    normalized.push({
      ac_id: acId,
      claim: String(rec.claim ?? ''),
      artifact_ref: String(rec.artifact_ref ?? rec.artifactRef ?? 'unreferenced-artifact'),
      test_command: typeof rec.test_command === 'string' ? rec.test_command : undefined,
      test_result: testResult,
      confidence: rawConf !== undefined && Number.isFinite(rawConf) ? rawConf : undefined
    });
  }

  if (rawItems.length > 0 && normalized.length === 0) {
    return { ok: false, field: fieldName, reason: `No valid evidence items (missing ac_id) in "${fieldName}".` };
  }

  return { ok: true, value: normalized };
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
      tokenBudget: parseFiniteInt(p.tokenBudget),
      page: parseFiniteInt(p.page),
      pageSize: parseFiniteInt(p.pageSize),
      passport: extractPassport(p, context),
      hydrateRemote: parseBooleanFlag(p.hydrateRemote, true)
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
      ttlSeconds: parseFiniteInt(p.ttlSeconds),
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
  const issueKey = String(p.issueKey ?? '');

  const filesRes = parseFilesTouched(p);
  if (!filesRes.ok) {
    throw new InvalidPayloadError(filesRes.field, filesRes.reason);
  }
  const atomsRes = parseAtomsList(p);
  if (!atomsRes.ok) {
    throw new InvalidPayloadError(atomsRes.field, atomsRes.reason);
  }
  const clockRes = extractClock(p);
  if (!clockRes.ok) {
    throw new InvalidPayloadError(clockRes.field, clockRes.reason);
  }

  return service.checkpoint(
    {
      issueKey,
      summary: String(p.summary ?? ''),
      filesTouched: filesRes.value,
      nextStep: String(p.nextStep ?? 'Continue verification'),
      atoms: atomsRes.value,
      observedClock: clockRes.value,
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
  const issueKey = String(p.issueKey ?? '');

  const evidenceRes = parseEvidenceList(p);
  if (!evidenceRes.ok) {
    throw new InvalidPayloadError(evidenceRes.field, evidenceRes.reason);
  }
  const clockRes = extractClock(p);
  if (!clockRes.ok) {
    throw new InvalidPayloadError(clockRes.field, clockRes.reason);
  }

  return service.submitEvidence(
    {
      issueKey,
      evidence: evidenceRes.value,
      observedClock: clockRes.value,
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
      releaseLease: parseBooleanFlag(p.releaseLease, true),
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
  const issueKey = String(p.issueKey ?? '');
  const verdictRaw = String(p.verdict ?? 'DRIFT').toUpperCase();
  const verdict: AuditVerdict = ['PASS', 'DRIFT', 'BLOCKED'].includes(verdictRaw)
    ? (verdictRaw as AuditVerdict)
    : 'DRIFT';

  const clockRes = extractClock(p);
  if (!clockRes.ok) {
    throw new InvalidPayloadError(clockRes.field, clockRes.reason);
  }

  return service.writeShadowVerdict(
    {
      issueKey,
      verdict,
      rationale: String(p.rationale ?? 'Shadow review audit verdict recorded'),
      observedClock: clockRes.value,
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
