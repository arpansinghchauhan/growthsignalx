// Turns one finished `claude -p` execution into exactly one terminal outcome.
// Input is the raw stdout (preferably `--output-format json`) plus the process exit code.
// Pure and clock-injected so every branch is testable with fixtures.

export const RESULT_RE = /^\s*AUTOPILOT: (CONTINUE|RETRY|IDLE|STOP)\b(.*)$/gm;
const LIMIT_RE =
  /(hit your .{0,30}limit|usage limit|limit reached|limit will reset|out of (usage )?credits|rate[ _-]?limit(ed)?|resets? (at )?\d{1,2}(:\d{2})?\s*(am|pm))/i;
// Precedence when one output carries conflicting result lines: the safest outcome wins.
const SAFETY_ORDER = ['STOP', 'RETRY', 'IDLE', 'CONTINUE'];

const CLAIM_RE = /^(GSX-\d+)\s+(merged|needs-owner|awaiting-review)\s*$/;
const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** Parse the stdout of a run; JSON when possible, else treat the whole text as the result. */
export function parseOutput(raw) {
  const text = (raw ?? '').replace(/^\uFEFF/, '').trim();
  try {
    const j = JSON.parse(text);
    if (j && typeof j === 'object' && !Array.isArray(j))
      return { json: j, body: String(j.result ?? '') };
    if (Array.isArray(j)) {
      const last = [...j].reverse().find((e) => e?.type === 'result');
      if (last) return { json: last, body: String(last.result ?? '') };
    }
  } catch {
    /* plain text output */
  }
  return { json: null, body: text };
}

/** Next reset moment named in a limit message, or null. Times are local, as the CLI prints them. */
export function parseReset(text, now = new Date()) {
  const dated = text.match(
    /resets?\s+(?:on\s+)?([A-Z][a-z]{2,8})\s+(\d{1,2}),?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i,
  );
  if (dated && MONTHS[dated[1].slice(0, 3).toLowerCase()] !== undefined) {
    let h = Number(dated[3]) % 12;
    if (dated[5].toLowerCase() === 'pm') h += 12;
    let d = new Date(
      now.getFullYear(),
      MONTHS[dated[1].slice(0, 3).toLowerCase()],
      Number(dated[2]),
      h,
      Number(dated[4] ?? 0),
    );
    if (d.getTime() < now.getTime() - 86400000)
      d = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate(), h, Number(dated[4] ?? 0));
    return d;
  }
  const timed = text.match(
    /(?:resets?|continue automatically)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i,
  );
  if (timed) {
    let h = Number(timed[1]) % 12;
    if (timed[3].toLowerCase() === 'pm') h += 12;
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, Number(timed[2] ?? 0));
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d;
  }
  return null;
}

export function classifyRun({
  raw,
  exitCode = 0,
  now = new Date(),
  defaultWaitMinutes = 30,
  graceMinutes = 5,
}) {
  const { json, body } = parseOutput(raw);
  const lines = [...body.matchAll(RESULT_RE)].map((m) => ({ kind: m[1], detail: m[2].trim() }));
  const meta = {
    sessionId: json?.session_id ?? null,
    subtype: json?.subtype ?? null,
    terminalReason: json?.terminal_reason ?? null,
    isError: json?.is_error ?? null,
    numTurns: json?.num_turns ?? null,
    durationMs: json?.duration_ms ?? null,
    usage: json?.usage
      ? {
          input: json.usage.input_tokens ?? 0,
          output: json.usage.output_tokens ?? 0,
          cacheCreate: json.usage.cache_creation_input_tokens ?? 0,
          cacheRead: json.usage.cache_read_input_tokens ?? 0,
        }
      : null,
    apiEquivalentCostUsd: json?.total_cost_usd ?? null, // an estimate, never a charge
    resultLines: lines.length,
  };

  // A failed execution (error result, non-success subtype or non-zero exit) can never complete a ticket.
  const failedExec = json
    ? json.is_error === true ||
      (json.subtype != null && json.subtype !== 'success') ||
      exitCode !== 0
    : exitCode !== 0;
  const base = { ...meta, failedExec, sleepSeconds: 0, resetAt: null };

  // The result line wins over prose: a finished run may mention "rate limit" in its report.
  if (lines.length) {
    const kinds = [...new Set(lines.map((l) => l.kind))];
    const kind = SAFETY_ORDER.find((k) => kinds.includes(k));
    const chosen = [...lines].reverse().find((l) => l.kind === kind);
    const sameKind = lines.filter((l) => l.kind === kind);
    const detailConflict = new Set(sameKind.map((l) => l.detail.replace(/\s+/g, ' '))).size > 1;
    const conflict = kinds.length > 1 || detailConflict;
    if (failedExec && (kind === 'CONTINUE' || kind === 'IDLE')) {
      const limited = LIMIT_RE.test(body) || LIMIT_RE.test(String(json?.error ?? ''));
      if (!limited)
        return {
          ...base,
          outcome: 'CRASH',
          detail: `AUTOPILOT: ${kind} marker on a failed execution (exit ${exitCode}, ${json?.subtype ?? 'no json'}); not trusted`,
          conflict,
          failedWithMarker: true,
        };
    } else if (kind === 'CONTINUE') {
      const claims = [
        ...new Set(
          sameKind.map((l) => {
            const m = l.detail.match(CLAIM_RE);
            return m ? `${m[1]} ${m[2]}` : null;
          }),
        ),
      ];
      if (claims.includes(null))
        return {
          ...base,
          outcome: 'UNVERIFIED',
          detail:
            'CONTINUE needs "GSX-<n> merged", "GSX-<n> needs-owner" or "GSX-<n> awaiting-review"',
          conflict,
        };
      if (claims.length > 1)
        return {
          ...base,
          outcome: 'CONFLICT',
          detail: `conflicting completion markers: ${sameKind.map((l) => l.detail).join(' / ')}`,
          conflict: true,
        };
      if (kinds.length > 1)
        return {
          ...base,
          outcome: 'CONFLICT',
          detail: `CONTINUE alongside ${kinds.filter((k) => k !== 'CONTINUE').join(', ')}`,
          conflict: true,
        };
      const m = chosen.detail.match(CLAIM_RE);
      return {
        ...base,
        outcome: 'CONTINUE',
        detail: chosen.detail,
        conflict: false,
        ticket: m[1],
        claim: m[2],
      };
    }
    if (!(failedExec && (kind === 'CONTINUE' || kind === 'IDLE')))
      return { ...base, outcome: kind, detail: chosen.detail, conflict };
  }

  const errorText = [body, json?.error, json?.api_error_status && String(json.api_error_status)]
    .filter(Boolean)
    .join('\n');
  const looksLimited = json
    ? (json.is_error === true || exitCode !== 0 || json.api_error_status === 429) &&
      LIMIT_RE.test(errorText)
    : LIMIT_RE.test(errorText);
  if (looksLimited) {
    const reset = parseReset(errorText, now);
    let sleepSeconds = defaultWaitMinutes * 60;
    if (reset) {
      const s = Math.ceil((reset.getTime() - now.getTime()) / 1000) + graceMinutes * 60;
      if (s > 60 && s < 8 * 24 * 3600) sleepSeconds = s;
    }
    return {
      ...base,
      outcome: 'LIMIT',
      detail: errorText.split('\n')[0].slice(0, 200),
      conflict: false,
      sleepSeconds,
      resetAt: reset ? reset.toISOString() : null,
    };
  }

  return {
    ...base,
    outcome: 'CRASH',
    detail: json
      ? `no result line (${json.subtype ?? 'unknown'}, exit ${exitCode})`
      : `no result line, exit ${exitCode}`,
    conflict: false,
    sleepSeconds: 0,
    resetAt: null,
  };
}
