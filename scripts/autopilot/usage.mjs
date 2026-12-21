// Explicit initialization by the owner; read/reserve/settle are offline and do not call a model.
import fs from 'node:fs';
import path from 'node:path';
import { validateAuthorization } from './gate.lib.mjs';
import {
  dayUsage,
  settleInterrupted,
  initialUsage,
  reserveUsage,
  settleUsage,
  verifyUsage,
  writeUsage,
} from './usage-state.mjs';

const [cmd, dir, runId, minutes, log] = process.argv.slice(2);
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
try {
  const auth = read(path.join(dir, 'AUTHORIZATION.json'));
  const v = validateAuthorization(auth);
  if (!v.ok) throw new Error(v.reason);
  const file = path.join(dir, 'usage.json');
  if (cmd === 'init') {
    // No reinitialization, including after a crash. Preserve old batch directories.
    for (const f of ['usage.json', 'state.json', 'recovery.json', 'batch.json', 'batches.jsonl'])
      if (fs.existsSync(path.join(dir, f)))
        throw new Error('batch history exists; do not reset accounting');
    fs.writeFileSync(file, JSON.stringify(initialUsage(auth), null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ ok: true }));
  } else {
    const state = read(file);
    let next;
    if (cmd === 'get') next = verifyUsage(state, auth);
    else if (cmd === 'reserve') next = reserveUsage(state, auth, runId);
    else if (cmd === 'settle')
      next = settleUsage(state, auth, runId, Number(minutes), fs.readFileSync(log, 'utf8'));
    else if (cmd === 'settle-interrupted') {
      // Safe only at runner start, while holding the single-instance lock. Idempotent when nothing is pending.
      const L = auth.limits ?? {};
      const r = settleInterrupted(state, auth, state.pendingRun ?? runId, {
        maxMinutes: L.maxRunMinutes ?? L.maxRuntimeMinutes,
      });
      if (r.settled) writeUsage(file, r.state);
      console.log(JSON.stringify({ ok: true, settled: r.settled, minutes: r.minutes ?? 0 }));
      process.exit(0);
    } else throw new Error('expected init|get|reserve|settle|settle-interrupted');
    if (cmd !== 'get') writeUsage(file, next);
    console.log(JSON.stringify({ ok: true, ...next, today: dayUsage(next) }));
  }
} catch (e) {
  console.log(JSON.stringify({ ok: false, reason: String(e.message).slice(0, 160) }));
  process.exitCode = 1;
}
