import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregate,
  readBucket,
  shellReadTarget,
  summariseRuns,
  summariseTranscript,
  ticketOf,
} from './lib.mjs';

const asst = (id, usage, content = [], extra = {}) => ({
  type: 'assistant',
  sessionId: 's1',
  gitBranch: 'GSX-7-thing',
  timestamp: '2026-12-16T01:00:00Z',
  effort: 'medium',
  message: { id, model: 'm1', usage, content },
  ...extra,
});
const U = (o, cr = 0, cw = 0, i = 1) => ({
  input_tokens: i,
  output_tokens: o,
  cache_read_input_tokens: cr,
  cache_creation_input_tokens: cw,
});
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, text) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] },
});

test('streaming duplicates of one message are counted once (max per field)', () => {
  const s = summariseTranscript([
    asst('a', U(5, 100, 10)),
    asst('a', U(40, 100, 10)),
    asst('b', U(7, 200, 0)),
  ]);
  assert.equal(s.turns, 2);
  assert.equal(s.rawAssistantRecords, 3);
  assert.deepEqual(s.tokens, { input: 2, output: 47, cacheCreate: 10, cacheRead: 300 });
  assert.equal(s.ticket, 'GSX-7');
  assert.deepEqual(s.efforts, ['medium']);
});

test('tool output sizes are attributed by tool, read target and shell class', () => {
  const s = summariseTranscript([
    asst('a', U(1), [
      toolUse('t1', 'Read', { file_path: 'C:/x/growthsignalx/docs/Implement.md' }),
      toolUse('t2', 'Bash', { command: 'cat docs/ADR/0001-tech-stack.md' }),
      toolUse('t3', 'Bash', { command: 'gh pr diff 9' }),
    ]),
    result('t1', 'x'.repeat(100)),
    result('t2', 'y'.repeat(50)),
    result('t3', 'z'.repeat(70)),
  ]);
  assert.equal(s.toolOutput.Read.chars, 100);
  assert.equal(s.toolOutput.Bash.chars, 120);
  assert.equal(s.bashByClass['gh pr diff'].chars, 70);
  assert.equal(readBucket('C:/x/growthsignalx/docs/Implement.md'), 'docs/Implement.md');
  assert.equal(readBucket('docs/ADR/0001-tech-stack.md'), 'docs/ADR/*');
  assert.equal(shellReadTarget('cd /x && sed -n 1,20p docs/AUTOPILOT.md'), 'docs/AUTOPILOT.md');
});

test('limit messages mark a session interrupted; a result line marks it completed', () => {
  const cut = summariseTranscript([
    asst('a', U(1)),
    {
      type: 'system',
      subtype: 'informational',
      content: 'Usage limit reached · set to continue automatically at 5:40am',
    },
  ]);
  assert.equal(cut.status, 'interrupted-limit');
  assert.equal(cut.limitHits, 1);
  const done = summariseTranscript([
    asst('a', U(1), [{ type: 'text', text: 'done\nAUTOPILOT: CONTINUE GSX-7 merged' }]),
  ]);
  assert.equal(done.status, 'completed');
});

test('aggregate separates main and subagent tokens and keeps no transcript text', () => {
  const main = summariseTranscript([asst('a', U(10, 1000, 100))]);
  main.subagents = {
    count: 1,
    tokens: { input: 1, output: 5, cacheCreate: 0, cacheRead: 50 },
    turns: 3,
  };
  const agg = aggregate([main]);
  assert.equal(agg.subagentTokens.cacheRead, 50);
  assert.equal(agg.mainTokens.cacheRead, 1000);
  assert.ok(!JSON.stringify(agg).includes('AUTOPILOT'));
});

test('ticketOf and summariseRuns', () => {
  assert.equal(ticketOf('main', 'GSX-12-foo'), 'GSX-12');
  const r = summariseRuns([
    { outcome: 'CONTINUE', usage: { input: 1, output: 2, cacheCreate: 3, cacheRead: 4 } },
    { outcome: 'LIMIT' },
    { outcome: 'IDLE', conflict: true },
  ]);
  assert.deepEqual(
    [r.executions, r.limitInterruptions, r.cleanFinishes, r.conflicts, r.tokens.cacheRead],
    [3, 1, 2, 1, 4],
  );
});

test('a session is attributed to a ticket only when it ran on exactly one GSX branch', () => {
  const onBranch = summariseTranscript([asst('a', U(1))]);
  assert.deepEqual([onBranch.ticket, onBranch.ticketSource], ['GSX-7', 'branch']);
  const onMain = summariseTranscript([
    asst('a', U(1), [toolUse('t', 'Bash', { command: 'gh pr view GSX-9' })], { gitBranch: 'main' }),
  ]);
  assert.deepEqual(
    [onMain.ticket, onMain.ticketSource, onMain.mentionedTickets],
    [null, 'mention-only', ['GSX-9']],
  );
  const two = summariseTranscript([asst('a', U(1)), asst('b', U(1), [], { gitBranch: 'GSX-8-x' })]);
  assert.deepEqual([two.ticket, two.ticketSource], [null, 'ambiguous-multiple-branches']);
  const agg = aggregate([onMain, two]);
  assert.equal(agg.byTicket['(unattributed)'].sessions, 2);
  assert.equal(agg.mentionOnly['GSX-9'], 1);
});
