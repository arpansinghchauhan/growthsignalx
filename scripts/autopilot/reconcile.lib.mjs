// A completion claim ("GSX-n merged" / "GSX-n needs-owner") is only believed when Jira and GitHub agree.
import { ticketOfBranch } from './gate.lib.mjs';
import { parseOutput } from './classify.lib.mjs';

/** First JSON object with a "status" in a Claude result (the read-only Jira lookup), or null. */
export function parseJiraAnswer(raw) {
  const { body } = parseOutput(raw);
  for (const m of body.matchAll(/\{[^{}]*\}/g)) {
    try {
      const j = JSON.parse(m[0]);
      if (j && typeof j.status === 'string')
        return {
          ticket: j.ticket ?? null,
          status: j.status,
          labels: Array.isArray(j.labels) ? j.labels.map(String) : [],
        };
    } catch {
      /* not this one */
    }
  }
  return null;
}

export function reconcile({ ticket, claim, jira, prs }) {
  const reasons = [];
  if (!jira) return { ok: false, reasons: ['Jira state could not be read'] };
  if (jira.ticket && jira.ticket !== ticket)
    reasons.push(`Jira answered for ${jira.ticket}, not ${ticket}`);
  const mine = prs.filter((p) => ticketOfBranch(p.headRefName) === ticket);
  const merged = mine.filter((p) => p.state === 'MERGED');
  if (claim === 'merged') {
    if (!merged.length) reasons.push(`no merged PR found for ${ticket} on GitHub`);
    if (!/^done$/i.test(jira.status)) reasons.push(`Jira status is "${jira.status}", not Done`);
    if (!jira.labels.includes('auto-merged'))
      reasons.push('Jira issue lacks the auto-merged label');
  } else if (claim === 'needs-owner') {
    if (!jira.labels.includes('needs-owner'))
      reasons.push('Jira issue lacks the needs-owner label');
    if (merged.length)
      reasons.push(`${ticket} is claimed needs-owner but PR #${merged[0].number} is merged`);
    if (/^done$/i.test(jira.status))
      reasons.push('Jira status is Done but the claim is needs-owner');
  } else reasons.push(`unknown claim "${claim}"`);
  return { ok: reasons.length === 0, reasons };
}
