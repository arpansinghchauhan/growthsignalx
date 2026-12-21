// Offline accounting for a single, owner-approved batch. Claude's reported USD is an
// estimate/cap signal, not an invoice or subscription quota. Unknown never becomes zero.
import fs from 'node:fs';
import path from 'node:path';
import { grantDigest } from './jira.lib.mjs';

const validNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function initialUsage(auth) {
  return {
    authId: auth.id,
    grantDigest: grantDigest(auth),
    minutes: 0,
    usd: 0,
    days: {},
    pendingRun: null,
  };
}

const dayKey = (now) => now.toISOString().slice(0, 10);

/**
 * Cumulative totals never reset. Standing grants cap each UTC day (state.days) instead of the lifetime, so
 * the cap renews itself without owner action while the history stays intact. Returns when the day rolls over.
 */
export function dayUsage(state, now = new Date()) {
  const d = state.days?.[dayKey(now)] ?? { minutes: 0, usd: 0 };
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { minutes: d.minutes, usd: d.usd, nextResetAt: next.toISOString() };
}

export function verifyUsage(state, auth, { allowPending = false } = {}) {
  if (
    !state ||
    state.authId !== auth.id ||
    state.grantDigest !== grantDigest(auth) ||
    !validNumber(state.minutes) ||
    !validNumber(state.usd) ||
    !Object.hasOwn(state, 'pendingRun') ||
    (state.days !== undefined &&
      (typeof state.days !== 'object' ||
        state.days === null ||
        !Object.values(state.days).every((d) => validNumber(d?.minutes) && validNumber(d?.usd))))
  )
    throw new Error('usage state missing, damaged or not bound to this exact grant');
  if (state.pendingRun !== null) {
    if (!allowPending || typeof state.pendingRun !== 'string' || !state.pendingRun)
      throw new Error('prior run has unsettled usage; owner reconciliation required');
  }
  return state;
}

export function reserveUsage(state, auth, runId, now = new Date()) {
  verifyUsage(state, auth);
  if (!runId) throw new Error('run ID required');
  return { ...state, pendingRun: runId, pendingSince: now.toISOString() };
}

/**
 * A run cut off by a crash, kill or reboot never reported its cost. Rather than demanding an arbitrary dollar
 * settlement, record its measured elapsed time (capped at the per-run limit), leave its dollar estimate unknown
 * (it is informational on a subscription), and keep an audit entry. Totals only ever grow; nothing is reset.
 */
export function settleInterrupted(
  state,
  auth,
  runId,
  { now = new Date(), maxMinutes = Infinity } = {},
) {
  verifyUsage(state, auth, { allowPending: true });
  if (state.pendingRun === null) return { state, settled: false };
  if (state.pendingRun !== runId) throw new Error('run accounting does not match reservation');
  const since = Date.parse(state.pendingSince ?? '');
  const elapsed = Number.isFinite(since) ? Math.max(0, (now.getTime() - since) / 60000) : 0;
  const minutes = Math.min(elapsed, maxMinutes);
  const today = dayUsage(state, now);
  const next = {
    ...state,
    minutes: state.minutes + minutes,
    days: { ...state.days, [dayKey(now)]: { minutes: today.minutes + minutes, usd: today.usd } },
    interrupted: [
      ...(state.interrupted ?? []),
      { runId, minutes, usd: null, at: now.toISOString() },
    ],
    pendingRun: null,
    pendingSince: null,
  };
  return { state: verifyUsage(next, auth), settled: true, minutes };
}

export function reportedCost(raw) {
  const r = JSON.parse(raw);
  if (r?.type !== 'result' || !validNumber(r.total_cost_usd))
    throw new Error('Claude reported cost unknown; no further run authorized');
  return r.total_cost_usd;
}

export function settleUsage(state, auth, runId, minutes, raw, now = new Date()) {
  verifyUsage(state, auth, { allowPending: true });
  if (!runId || state.pendingRun !== runId || !validNumber(minutes))
    throw new Error('run accounting does not match reservation');
  const cost = reportedCost(raw);
  const today = dayUsage(state, now);
  const next = {
    ...state,
    minutes: state.minutes + minutes,
    usd: state.usd + cost,
    days: {
      ...state.days,
      [dayKey(now)]: { minutes: today.minutes + minutes, usd: today.usd + cost },
    },
    pendingRun: null,
    pendingSince: null,
  };
  return verifyUsage(next, auth);
}

/** Atomic same-directory replacement. Missing or unreadable state is never initialized by a run. */
export function writeUsage(file, state) {
  const tmp = path.join(path.dirname(file), '.usage-' + process.pid + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { flag: 'wx' });
  fs.renameSync(tmp, file);
}
