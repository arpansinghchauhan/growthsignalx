// Offline accounting for a single, owner-approved batch. Claude's reported USD is an
// estimate/cap signal, not an invoice or subscription quota. Unknown never becomes zero.
import fs from 'node:fs';
import path from 'node:path';
import { grantDigest } from './jira.lib.mjs';

const validNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function initialUsage(auth) {
  return { authId: auth.id, grantDigest: grantDigest(auth), minutes: 0, usd: 0, pendingRun: null };
}

export function verifyUsage(state, auth, { allowPending = false } = {}) {
  if (
    !state ||
    state.authId !== auth.id ||
    state.grantDigest !== grantDigest(auth) ||
    !validNumber(state.minutes) ||
    !validNumber(state.usd) ||
    !Object.hasOwn(state, 'pendingRun')
  )
    throw new Error('usage state missing, damaged or not bound to this exact grant');
  if (state.pendingRun !== null) {
    if (!allowPending || typeof state.pendingRun !== 'string' || !state.pendingRun)
      throw new Error('prior run has unsettled usage; owner reconciliation required');
  }
  return state;
}

export function reserveUsage(state, auth, runId) {
  verifyUsage(state, auth);
  if (!runId) throw new Error('run ID required');
  return { ...state, pendingRun: runId };
}

export function reportedCost(raw) {
  const r = JSON.parse(raw);
  if (r?.type !== 'result' || !validNumber(r.total_cost_usd))
    throw new Error('Claude reported cost unknown; no further run authorized');
  return r.total_cost_usd;
}

export function settleUsage(state, auth, runId, minutes, raw) {
  verifyUsage(state, auth, { allowPending: true });
  if (!runId || state.pendingRun !== runId || !validNumber(minutes))
    throw new Error('run accounting does not match reservation');
  const cost = reportedCost(raw);
  const next = {
    ...state,
    minutes: state.minutes + minutes,
    usd: state.usd + cost,
    pendingRun: null,
  };
  return verifyUsage(next, auth);
}

/** Atomic same-directory replacement. Missing or unreadable state is never initialized by a run. */
export function writeUsage(file, state) {
  const tmp = path.join(path.dirname(file), '.usage-' + process.pid + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { flag: 'wx' });
  fs.renameSync(tmp, file);
}
