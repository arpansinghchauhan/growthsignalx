// Dependency-free analysis of Claude Code session transcripts (JSONL).
// Measured values come straight from the transcript; anything not present stays null and is listed in
// UNAVAILABLE. Nothing here stores prompts or tool output text: only counts and sizes leave this module.
import fs from 'node:fs';
import path from 'node:path';

export const UNAVAILABLE = [
  'Subscription quota consumed (the transcript has token counts, not quota)',
  'Actual charges (totalCostUSD in transcripts is an API-equivalent estimate, never a bill)',
  'Per-turn thinking tokens for most records (only present when the CLI writes them)',
];

const TOKEN_FIELDS = ['input', 'output', 'cacheCreate', 'cacheRead'];
const emptyTokens = () => ({ input: 0, output: 0, cacheCreate: 0, cacheRead: 0 });

export function readJsonl(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a half-written last line is expected in interrupted sessions */
    }
  }
  return out;
}

const textLength = (content) => {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) return content.reduce((n, c) => n + (c?.text ? c.text.length : 0), 0);
  return 0;
};

/** First GSX-<n> found in a branch name, else in a string. */
export const ticketOf = (...candidates) => {
  for (const c of candidates) {
    const m = typeof c === 'string' && c.match(/GSX-\d+/);
    if (m) return m[0];
  }
  return null;
};

/** File argument of a cat/head/tail/sed/Get-Content style read, else null. */
export function shellReadTarget(cmd = '') {
  const m = cmd
    .trim()
    .replace(/^cd [^&;]+(&&|;)\s*/, '')
    .match(/^(?:cat|head|tail|sed|less|bat|Get-Content|type)\b([^|;&]*)/);
  if (!m) return null;
  const parts = m[1]
    .trim()
    .split(/\s+/)
    .filter((p) => p && !p.startsWith('-') && !/^\d+[,p]?/.test(p) && !/^['"]?\d+(,\d+)?p/.test(p));
  const f = parts.reverse().find((p) => /[/\\.]/.test(p));
  return f ? f.replace(/^['"]|['"]$/g, '') : null;
}

function bashClass(cmd = '') {
  const c = cmd.trim().replace(/^cd [^&;]+(&&|;)\s*/, '');
  const m = c.match(
    /^(gh (?:pr|run|api|issue) \w+|git \w+|pnpm(?: -r)?(?: --filter \S+)? \w+|npx? \w+|node|prettier|eslint|tsc|\w+)/,
  );
  return m ? m[1] : 'other';
}

/**
 * Summarise one transcript (main or subagent). Streaming writes the same API message several times:
 * usage is deduplicated by message id, keeping the largest value of each field.
 */
export function summariseTranscript(records, { file = '', isSubagent = false } = {}) {
  const messages = new Map(); // message id -> {model, effort, usage}
  const toolNames = new Map(); // tool_use id -> {name, key}
  const toolBytes = {}; // name -> {calls, chars}
  const bashBytes = {};
  const readBytes = {};
  const resultSizeByUse = new Map();
  let first = null;
  let last = null;
  let limitHits = 0;
  let resetText = null;
  let turnMs = 0;
  let lastText = '';
  const branchTickets = new Set();
  const mentionedTickets = new Set();
  let sessionId = null;
  const subagentCalls = [];
  const verdicts = [];
  const prLinks = new Set();

  for (const r of records) {
    if (r.timestamp) {
      const t = Date.parse(r.timestamp);
      if (!Number.isNaN(t)) {
        if (first === null || t < first) first = t;
        if (last === null || t > last) last = t;
      }
    }
    sessionId ??= r.sessionId ?? null;
    const bt = ticketOf(r.gitBranch);
    if (bt) branchTickets.add(bt);
    if (r.type === 'pr-link' && r.prNumber) prLinks.add(r.prNumber);
    if (r.type === 'system' && r.subtype === 'turn_duration') turnMs += r.durationMs ?? 0;
    if (r.type === 'system' && /limit/i.test(r.content ?? '')) {
      limitHits++;
      resetText =
        (r.content.match(/(continue automatically at|resets?)\s+(.+)$/i) ?? [])[2] ?? resetText;
    }
    if (r.type === 'assistant' && r.message) {
      const m = r.message;
      const u = m.usage ?? {};
      const prev = messages.get(m.id) ?? {
        model: m.model,
        effort: r.effort ?? null,
        usage: emptyTokens(),
      };
      const cur = {
        input: u.input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        cacheCreate: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
      };
      for (const f of TOKEN_FIELDS) prev.usage[f] = Math.max(prev.usage[f], cur[f]);
      prev.model = m.model ?? prev.model;
      prev.effort = r.effort ?? prev.effort;
      messages.set(m.id, prev);
      for (const c of m.content ?? []) {
        if (c.type === 'text' && c.text) lastText = c.text;
        if (c.type !== 'tool_use') continue;
        const isShell = c.name === 'Bash' || c.name === 'PowerShell';
        const shellRead = isShell ? shellReadTarget(c.input?.command) : null;
        const key =
          c.name === 'Read'
            ? c.input?.file_path
            : (shellRead ?? (isShell ? bashClass(c.input?.command) : null));
        const asRead = c.name === 'Read' || Boolean(shellRead);
        toolNames.set(c.id, { name: c.name, key, asRead });
        const mt = ticketOf(c.input?.description, c.input?.command, c.input?.prompt);
        if (mt) mentionedTickets.add(mt);
        if (c.name === 'Agent')
          subagentCalls.push({
            description: c.input?.description ?? '',
            type: c.input?.subagent_type ?? null,
          });
      }
    }
    if (r.type === 'user' && Array.isArray(r.message?.content)) {
      for (const c of r.message.content) {
        if (c.type !== 'tool_result') continue;
        const size = textLength(c.content);
        const tool = toolNames.get(c.tool_use_id);
        if (!tool) continue;
        resultSizeByUse.set(c.tool_use_id, size);
        const slot = (toolBytes[tool.name] ??= { calls: 0, chars: 0 });
        slot.calls++;
        slot.chars += size;
        if (tool.key && tool.asRead) {
          const s = (readBytes[tool.key] ??= { calls: 0, chars: 0 });
          s.calls++;
          s.chars += size;
        } else if (tool.key) {
          const s = (bashBytes[tool.key] ??= { calls: 0, chars: 0 });
          s.calls++;
          s.chars += size;
        }
        if (tool.name === 'Agent') {
          const verdict = textLength(c.content)
            ? JSON.stringify(c.content).match(/\b(APPROVE|BLOCK)\b/g)
            : null;
          if (verdict) verdicts.push(verdict[verdict.length - 1]);
        }
      }
    }
  }

  const ctx = [...messages.values()].map(
    (m) => m.usage.input + m.usage.cacheCreate + m.usage.cacheRead,
  );
  const context = ctx.length
    ? {
        first: ctx[0],
        max: Math.max(...ctx),
        avg: Math.round(ctx.reduce((a, b) => a + b, 0) / ctx.length),
      }
    : null;
  const tokens = emptyTokens();
  const byModel = {};
  const efforts = new Set();
  for (const m of messages.values()) {
    for (const f of TOKEN_FIELDS) tokens[f] += m.usage[f];
    const slot = (byModel[m.model ?? 'unknown'] ??= { turns: 0, ...emptyTokens() });
    slot.turns++;
    for (const f of TOKEN_FIELDS) slot[f] += m.usage[f];
    if (m.effort) efforts.add(m.effort);
  }
  const resultLine =
    (lastText.match(/AUTOPILOT: (CONTINUE|RETRY|IDLE|STOP)[^\n]*/) ?? [])[0] ?? null;
  const status = resultLine
    ? 'completed'
    : limitHits
      ? 'interrupted-limit'
      : isSubagent
        ? 'subagent'
        : 'unknown';

  return {
    file: path.basename(file),
    sessionId,
    isSubagent,
    // Attribution is reliable only when the session ran on exactly one GSX branch. A mention in a command or
    // prompt is not evidence of whose work it was, so those sessions stay unattributed.
    ticket: branchTickets.size === 1 ? [...branchTickets][0] : null,
    ticketSource:
      branchTickets.size === 1
        ? 'branch'
        : branchTickets.size > 1
          ? 'ambiguous-multiple-branches'
          : mentionedTickets.size
            ? 'mention-only'
            : 'none',
    mentionedTickets: [...mentionedTickets],
    models: byModel,
    efforts: [...efforts],
    tokens,
    context,
    turns: messages.size,
    rawAssistantRecords: records.filter((r) => r.type === 'assistant').length,
    wallMs: first !== null && last !== null ? last - first : null,
    activeMs: turnMs || null,
    toolOutput: toolBytes,
    bashByClass: bashBytes,
    readByFile: readBytes,
    subagentCalls,
    reviewVerdicts: verdicts,
    prNumbers: [...prLinks],
    limitHits,
    resetText,
    resultLine,
    status,
    subagents: { count: 0, tokens: emptyTokens(), turns: 0 },
  };
}

/** Summarise a project directory: main sessions with their subagents rolled in. */
export function summariseProject(dir) {
  const sessions = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const id = name.slice(0, -'.jsonl'.length);
    const main = summariseTranscript(readJsonl(path.join(dir, name)), { file: name });
    const subDir = path.join(dir, id, 'subagents');
    const subs = fs.existsSync(subDir)
      ? fs
          .readdirSync(subDir)
          .filter((f) => f.endsWith('.jsonl'))
          .map((f) =>
            summariseTranscript(readJsonl(path.join(subDir, f)), { file: f, isSubagent: true }),
          )
      : [];
    const subTokens = emptyTokens();
    for (const s of subs) for (const f of TOKEN_FIELDS) subTokens[f] += s.tokens[f];
    main.subagents = {
      count: subs.length,
      tokens: subTokens,
      turns: subs.reduce((n, s) => n + s.turns, 0),
    };
    sessions.push(main);
  }
  return sessions;
}

const sum = (rows, pick) => rows.reduce((n, r) => n + pick(r), 0);

/** Aggregate only: no prompts, no paths outside the repo's own docs, no transcript text. */
export function aggregate(sessions) {
  const byTicket = {};
  const mentionOnly = {};
  for (const s of sessions)
    if (!s.ticket)
      for (const t of s.mentionedTickets ?? []) mentionOnly[t] = (mentionOnly[t] ?? 0) + 1;
  for (const s of sessions) {
    const k = s.ticket ?? '(unattributed)';
    const t = (byTicket[k] ??= {
      sessions: 0,
      completed: 0,
      interrupted: 0,
      turns: 0,
      reviews: 0,
      ...emptyTokens(),
      subOutput: 0,
      subCacheRead: 0,
      subCacheCreate: 0,
      subInput: 0,
    });
    t.sessions++;
    if (s.status === 'completed') t.completed++;
    if (s.status === 'interrupted-limit') t.interrupted++;
    t.turns += s.turns;
    t.reviews += s.subagentCalls.filter((c) => /review/i.test(c.description)).length;
    for (const f of TOKEN_FIELDS) t[f] += s.tokens[f];
    t.subInput += s.subagents.tokens.input;
    t.subOutput += s.subagents.tokens.output;
    t.subCacheRead += s.subagents.tokens.cacheRead;
    t.subCacheCreate += s.subagents.tokens.cacheCreate;
  }
  const toolTotals = {};
  const bashTotals = {};
  const docReads = {};
  for (const s of sessions) {
    for (const [k, v] of Object.entries(s.toolOutput)) {
      const t = (toolTotals[k] ??= { calls: 0, chars: 0 });
      t.calls += v.calls;
      t.chars += v.chars;
    }
    for (const [k, v] of Object.entries(s.bashByClass)) {
      const t = (bashTotals[k] ??= { calls: 0, chars: 0 });
      t.calls += v.calls;
      t.chars += v.chars;
    }
    for (const [k, v] of Object.entries(s.readByFile)) {
      const key = readBucket(k);
      const t = (docReads[key] ??= { calls: 0, chars: 0 });
      t.calls += v.calls;
      t.chars += v.chars;
    }
  }
  const tokens = emptyTokens();
  const sub = emptyTokens();
  for (const s of sessions) {
    for (const f of TOKEN_FIELDS) {
      tokens[f] += s.tokens[f];
      sub[f] += s.subagents.tokens[f];
    }
  }
  const ctxRows = sessions.filter((s) => s.context && s.turns >= 5);
  const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
  const context = {
    sessionsMeasured: ctxRows.length,
    avgFirstTurn: mean(ctxRows.map((s) => s.context.first)),
    avgPerTurn: mean(ctxRows.map((s) => s.context.avg)),
    avgMax: mean(ctxRows.map((s) => s.context.max)),
  };
  return {
    context,
    sessions: sessions.length,
    statuses: sessions.reduce((a, s) => ((a[s.status] = (a[s.status] ?? 0) + 1), a), {}),
    mainTokens: tokens,
    subagentTokens: sub,
    subagentCount: sum(sessions, (s) => s.subagents.count),
    turns: sum(sessions, (s) => s.turns),
    duplicateRecordsRemoved: sum(sessions, (s) => s.rawAssistantRecords - s.turns),
    limitHits: sum(sessions, (s) => s.limitHits),
    byTicket,
    mentionOnly,
    toolTotals,
    bashTotals,
    docReads,
    unavailable: UNAVAILABLE,
  };
}

/** Group a Read path into a coarse, shareable bucket (never the full local path). */
export function readBucket(p) {
  const n = p.replace(/\\/g, '/');
  const m = n.match(/growthsignalx\/(.*)$/i);
  const rel = m ? m[1] : /^([a-zA-Z]:|\/|~)/.test(n) ? null : n.replace(/^\.\//, '');
  if (!rel) return '(outside repo)';
  if (/^docs\/ADR\//.test(rel)) return 'docs/ADR/*';
  if (/^docs\/features\/Feature\d+_IMPLEMENTATION_STATUS/.test(rel))
    return 'docs/features/*_IMPLEMENTATION_STATUS';
  if (/^docs\/features\//.test(rel)) return rel.replace(/Feature\d+/, 'Feature###');
  if (/^docs\//.test(rel)) return rel;
  if (/^(ENGINEERING_STANDARDS|CLAUDE)\.md$/.test(rel)) return rel;
  if (/^apps\//.test(rel)) return 'apps/* source';
  return '(other repo file)';
}

/** Aggregate of ~/.gsx-autopilot/telemetry/runs.jsonl (one line per `claude -p` execution). */
export function summariseRuns(runs) {
  const outcomes = {};
  const tokens = emptyTokens();
  for (const r of runs) {
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    if (r.usage) for (const f of TOKEN_FIELDS) tokens[f] += r.usage[f] ?? 0;
  }
  const limits = outcomes.LIMIT ?? 0;
  return {
    executions: runs.length,
    outcomes,
    conflicts: runs.filter((r) => r.conflict).length,
    limitInterruptions: limits,
    cleanFinishes: runs.filter((r) => r.outcome === 'CONTINUE' || r.outcome === 'IDLE').length,
    tokens,
    withTokenData: runs.filter((r) => r.usage).length,
  };
}
