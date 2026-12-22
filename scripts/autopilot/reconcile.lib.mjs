// A completion claim ("GSX-n merged" / "GSX-n needs-owner" / "GSX-n awaiting-review") is only believed when Jira, GitHub and the gate ledger agree.
// Direct evidence only: the Jira issue, the exact approved PR/head/merge commit, never a model's report.
import { mergeMarker } from './jira.lib.mjs';

export function reconcile({ ticket, claim, jira, ledger, ghPr }) {
  const reasons = [];
  if (!jira) return { ok: false, reasons: ['Jira state could not be read'] };
  if (jira.key !== ticket)
    reasons.push(`Jira answered for ${jira.key ?? 'no issue'}, not ${ticket}`);
  if (/^done$/i.test(jira.status))
    reasons.push('Jira status is Done: agents leave issues In Review, so someone else moved it');
  const entry = (ledger?.merged ?? []).find((m) => m.ticket === ticket);
  let mergedHead = null;
  if (claim === 'merged') {
    if (!entry) reasons.push(`the gate ledger has no verified merge for ${ticket}`);
    else {
      if (entry.ci !== 'green')
        reasons.push(`post-merge CI for ${entry.mergeCommit?.slice(0, 7)} is ${entry.ci}`);
      if (!ghPr) reasons.push(`GitHub PR #${entry.pr} could not be read`);
      else {
        if (ghPr.number !== entry.pr || ghPr.state !== 'MERGED')
          reasons.push(`GitHub PR #${entry.pr} is not merged`);
        if (ghPr.headRefOid !== entry.head)
          reasons.push('merged PR head differs from the approved head');
        if (ghPr.mergeCommit?.oid !== entry.mergeCommit)
          reasons.push('merge commit differs from the ledger');
        if (!String(ghPr.headRefName).startsWith(ticket + '-'))
          reasons.push(`PR branch ${ghPr.headRefName} is not ${ticket}'s`);
        mergedHead = entry.head;
      }
      if (!/^in review$/i.test(jira.status))
        reasons.push(`Jira status is "${jira.status}", not In Review`);
      if (!jira.labels.includes('auto-merged'))
        reasons.push('Jira issue lacks the auto-merged label');
      if (!jira.comments.some((c) => c.body.includes(mergeMarker(entry))))
        reasons.push('Jira issue has no comment naming this PR, head and merge commit');
    }
  } else if (claim === 'needs-owner') {
    if (!jira.labels.includes('needs-owner'))
      reasons.push('Jira issue lacks the needs-owner label');
    if (entry) reasons.push(`${ticket} is claimed needs-owner but PR #${entry.pr} was merged`);
  } else if (claim === 'awaiting-review') {
    // A corrected head handed back to the independent reviewer: only believed when the gate ledger shows this ticket went
    // through correction mode and Jira carries the correction-ready comment, without needs-owner and without a merge.
    if (!(ledger?.corrections ?? []).some((c) => c.ticket === ticket))
      reasons.push(`the gate ledger has no correction attempt for ${ticket}`);
    if (!/^in review$/i.test(jira.status))
      reasons.push(`Jira status is "${jira.status}", not In Review`);
    if (jira.labels.includes('needs-owner'))
      reasons.push('Jira issue is labelled needs-owner: not awaiting the independent reviewer');
    if (!jira.comments.some((c) => c.body.includes('AUTOPILOT CORRECTION READY')))
      reasons.push('Jira issue has no AUTOPILOT CORRECTION READY comment');
    if (entry) reasons.push(`${ticket} is claimed awaiting-review but PR #${entry.pr} was merged`);
  } else reasons.push(`unknown claim "${claim}"`);
  return { ok: reasons.length === 0, reasons, mergedHead };
}
