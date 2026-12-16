// Jira adapter (REST, read plus the three idempotent writes). Credentials come from the environment only:
// JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN. Anything unavailable is an error, which callers treat as "no evidence".
// Tests set GSX_ALLOW_FIXTURES=1 and GSX_JIRA_FIXTURE=<json file keyed by issue key>; without both it is ignored.
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { normaliseIssue } from './jira.lib.mjs';

const fixture = () =>
  process.env.GSX_ALLOW_FIXTURES === '1' && process.env.GSX_JIRA_FIXTURE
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
  return normaliseIssue(
    await call('GET', `/rest/api/3/issue/${key}?fields=status,labels,comment,issuelinks`),
  );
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
