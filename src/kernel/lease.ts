import crypto from 'node:crypto';
import type { AgentPassport, LeaseRecord, VectorClock } from './types';

export const DEFAULT_LEASE_TTL_SECONDS = 900; // 15 minutes
export const MAX_LEASE_TTL_SECONDS = 7200; // 2 hours

export function sanitizePassport(passport?: Partial<AgentPassport> | null): AgentPassport {
  const client = String(passport?.client ?? 'unknown-client').trim().slice(0, 64) || 'unknown-client';
  const model = String(passport?.model ?? 'unknown-model').trim().slice(0, 80) || 'unknown-model';
  const session_id =
    String(passport?.session_id ?? 'anon-session').trim().slice(0, 96) || 'anon-session';
  return { client, model, session_id };
}

export function maskLeaseToken(lease: LeaseRecord | null): LeaseRecord | null {
  if (!lease) return null;
  return {
    ...lease,
    token: '[REDACTED]'
  };
}

export function isLeaseExpired(lease: LeaseRecord | null, nowIso: string = new Date().toISOString()): boolean {
  if (!lease) return true;
  const expiresMs = Date.parse(lease.expires_at);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) return true;
  return nowMs >= expiresMs;
}

export interface LeaseAttemptResult {
  status: 'ACQUIRED' | 'RENEWED' | 'CONFLICT';
  lease: LeaseRecord;
  conflict_holder?: AgentPassport;
  remaining_seconds: number;
  preempted_expired?: boolean;
}

export function evaluateLeaseAcquisition(
  existingLease: LeaseRecord | null,
  issueKey: string,
  passport: AgentPassport,
  intent: string,
  clock: VectorClock,
  ttlSeconds: number = DEFAULT_LEASE_TTL_SECONDS,
  nowIso: string = new Date().toISOString(),
  tokenOverride?: string
): LeaseAttemptResult {
  const safeTtlInput = Number.isFinite(ttlSeconds) ? ttlSeconds : DEFAULT_LEASE_TTL_SECONDS;
  const clampedTtl = Math.max(30, Math.min(MAX_LEASE_TTL_SECONDS, Math.floor(safeTtlInput)));
  const nowMs = Date.parse(nowIso);
  const expiresAt = new Date(nowMs + clampedTtl * 1000).toISOString();
  const cleanIntent = String(intent ?? '').trim().slice(0, 240) || 'active-implementation';

  if (existingLease && !isLeaseExpired(existingLease, nowIso)) {
    const remainingSec = Math.max(0, Math.round((Date.parse(existingLease.expires_at) - nowMs) / 1000));
    if (existingLease.holder.session_id === passport.session_id) {
      const renewed: LeaseRecord = {
        ...existingLease,
        holder: passport,
        intent: cleanIntent,
        expires_at: expiresAt,
        clock_at_acquire: { ...clock }
      };
      return {
        status: 'RENEWED',
        lease: renewed,
        remaining_seconds: clampedTtl
      };
    }

    return {
      status: 'CONFLICT',
      lease: maskLeaseToken(existingLease)!,
      conflict_holder: existingLease.holder,
      remaining_seconds: remainingSec
    };
  }

  const token =
    tokenOverride ??
    `lease_${issueKey}_${passport.session_id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}_${nowMs}_${crypto.randomBytes(6).toString('hex')}`;

  const acquired: LeaseRecord = {
    issue_key: issueKey,
    token,
    holder: passport,
    intent: cleanIntent,
    acquired_at: nowIso,
    expires_at: expiresAt,
    clock_at_acquire: { ...clock }
  };

  return {
    status: 'ACQUIRED',
    lease: acquired,
    remaining_seconds: clampedTtl,
    preempted_expired: Boolean(existingLease)
  };
}

export function validateCooperativeLease(
  lease: LeaseRecord | null,
  passport: AgentPassport,
  providedToken?: string,
  nowIso: string = new Date().toISOString()
): { valid: boolean; reason?: string } {
  const cleanToken = typeof providedToken === 'string' ? providedToken.trim() : '';
  if (!lease) {
    return {
      valid: false,
      reason: cleanToken
        ? 'No active cooperative lease exists for this issue (token rejected or already released).'
        : 'Active cooperative lease and matching leaseToken are required before mutating issue memory.'
    };
  }
  if (isLeaseExpired(lease, nowIso)) {
    return {
      valid: false,
      reason: `Cooperative lease held by ${lease.holder.client}/${lease.holder.model} expired at ${lease.expires_at}; acquire a fresh lease.`
    };
  }
  if (!lease.token || lease.token === '[REDACTED]') {
    return {
      valid: false,
      reason: 'Stored lease token is invalid or redacted; acquire a fresh cooperative lease.'
    };
  }
  if (lease.holder?.session_id !== passport.session_id) {
    return {
      valid: false,
      reason: `Issue leased by ${lease.holder?.client ?? 'unknown'}/${lease.holder?.model ?? 'unknown'} (session=${lease.holder?.session_id ?? 'unknown'}) until ${lease.expires_at}.`
    };
  }
  if (!cleanToken || cleanToken !== lease.token) {
    return {
      valid: false,
      reason: 'Missing or mismatched leaseToken for active session.'
    };
  }
  return { valid: true };
}
