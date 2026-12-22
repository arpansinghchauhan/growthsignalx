// Jira adapter (REST, read plus the three idempotent writes). Credentials come from the environment only:
// JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN. Anything unavailable is an error, which callers treat as "no evidence".
// Tests set GSX_ALLOW_FIXTURES=1 and GSX_JIRA_FIXTURE=<json file keyed by issue key>; without both it is ignored.
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { allComments, normaliseIssue } from './jira.lib.mjs';

export const fixturesEnabled = () =>
  process.env.GSX_ALLOW_FIXTURES === '1' && Boolean(process.env.GSX_JIRA_FIXTURE);
const fixture = () =>
  fixturesEnabled()
    ? JSON.parse(fs.readFileSync(process.env.GSX_JIRA_FIXTURE, 'utf8').replace(/^\uFEFF/, ''))
    : null;

const conn = () => {
  const { JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_API_TOKEN: token } = process.env;
  if (!base || !email || !token)
    throw new Error('Jira is not configured (JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN)');
  return {
    base: base.replace(/\/$/, ''),
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      // Node's fetch sends Accept-Language: *, and Jira then answers in the account's UI language (issue types and
      // statuses such as 故事/待办). Eligibility compares English names, so ask for English explicitly.
      'Accept-Language': 'en',
    },
  };
};

async function call(method, p, body) {
  const { base, headers } = conn();
  const r = await globalThis.fetch(base + p, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Jira ${method} ${p.split('?')[0]} -> ${r.status}`);
  return r.status === 204 ? null : r.json();
}

/** Normalised issue, or throws when Jira cannot be read. */
export async function getIssue(key) {
  const fx = fixture();
  if (fx) {
    if (!fx[key]) throw new Error(`fixture has no ${key}`);
    return fx[key];
  }
  const id = encodeURIComponent(key);
  const issue = await call(
    'GET',
    `/rest/api/3/issue/${id}?fields=status,labels,issuelinks,issuetype`,
  );
  const comments = await allComments((startAt) =>
    call('GET', `/rest/api/3/issue/${id}/comment?startAt=${startAt}&maxResults=100`),
  );
  const result = normaliseIssue({ ...issue, fields: { ...issue.fields, comment: { comments } } });
  if (!result || result.key !== key) throw new Error('Jira returned the wrong issue');
  return { ...result, commentsComplete: true };
}

/**
 * Who added or removed which labels, oldest first: [{at, accountId, added[], removed[]}]. Throws when the history cannot
 * be read completely, which callers treat as "origin unknown" (the hold stays).
 */
export async function getLabelEvents(key) {
  const fx = fixture();
  if (fx) {
    if (!fx[key]) throw new Error(`fixture has no ${key}`);
    return fx[key].labelEvents ?? null;
  }
  const id = encodeURIComponent(key);
  const events = [];
  let startAt = 0;
  for (;;) {
    const page = await call(
      'GET',
      `/rest/api/3/issue/${id}/changelog?startAt=${startAt}&maxResults=100`,
    );
    if (!Array.isArray(page?.values) || typeof page.total !== 'number')
      throw new Error('Jira changelog page is malformed');
    for (const h of page.values) {
      const items = (h.items ?? []).filter((i) => i.field === 'labels');
      if (!items.length) continue;
      const split = (s) =>
        String(s ?? '')
          .split(/\s+/)
          .filter(Boolean);
      const before = new Set(items.flatMap((i) => split(i.fromString)));
      const after = new Set(items.flatMap((i) => split(i.toString)));
      events.push({
        at: h.created,
        accountId: h.author?.accountId ?? null,
        added: [...after].filter((l) => !before.has(l)),
        removed: [...before].filter((l) => !after.has(l)),
      });
    }
    startAt += page.values.length;
    if (startAt >= page.total) break;
    if (!page.values.length) throw new Error('Jira changelog is incomplete');
  }
  return events;
}

export async function getActorAccountId() {
  if (fixturesEnabled()) return 'fixture-executor';
  const actor = await call('GET', '/rest/api/3/myself');
  if (!actor?.accountId) throw new Error('Jira execution account ID is unavailable');
  return actor.accountId;
}

export async function applyActions(key, acts) {
  if (fixture()) return acts.length; // fixtures are read-only
  for (const a of acts) {
    if (a.type === 'comment')
      await call('POST', `/rest/api/3/issue/${key}/comment`, {
        body: {
          type: 'doc',
          version: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: a.body }] }],
        },
      });
    else if (a.type === 'label')
      await call('PUT', `/rest/api/3/issue/${key}`, { update: { labels: [{ add: a.label }] } });
    else if (a.type === 'unlabel')
      await call('PUT', `/rest/api/3/issue/${key}`, { update: { labels: [{ remove: a.label }] } });
    else if (a.type === 'transition') {
      const t = (await call('GET', `/rest/api/3/issue/${key}/transitions`)).transitions.find(
        (x) => x.to?.name?.toLowerCase() === a.to.toLowerCase(),
      );
      if (!t) throw new Error(`no transition to ${a.to}`);
      await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
    }
  }
  return acts.length;
}

/**
 * Normalised issues matching a JQL query (first 50). In fixture mode the fixture's `__candidates` list of keys
 * stands in for the query. Throws when Jira cannot be read: callers treat that as "no evidence", never "no work".
 */
export async function searchIssues(jql) {
  const fx = fixture();
  if (fx) return (fx.__candidates ?? []).map((k) => fx[k]).filter(Boolean);
  const r = await call(
    'GET',
    `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=status,labels,issuelinks,issuetype&maxResults=50`,
  );
  if (!Array.isArray(r?.issues)) throw new Error('Jira search returned no issue list');
  return r.issues.map((i) => normaliseIssue(i)).filter(Boolean);
}
