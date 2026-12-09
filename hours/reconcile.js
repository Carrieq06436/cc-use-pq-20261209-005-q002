import { approvedOf, count, remaining } from './allocate.js';
import { historyOf } from './evidence.js';
import { shift, shifts, office } from './rules.js';
import { latestReview, latestAward } from './joint.js';

function label(day, occupied, claims) {
  const windows = occupied.flatMap(decision => decision.segments.map(segment => ({
    ...segment, owner: decision.id,
  }))).sort((left, right) => left.start - right.start || left.end - right.end);
  const references = claims.map(claim => {
    const event = shift(claim.event);
    const current = claim.decisions.at(-1);
    return {
      id: claim.id, title: event.title, start: claim.start, end: claim.end,
      decision: current?.status ?? 'pending', version: current?.version ?? null,
    };
  });
  return { day, windows, references, activeMinutes: count(windows) };
}

export function explainDay(state, student, day) {
  const decisions = approvedOf(state, student, day);
  const claims = state.claims.filter(claim => claim.student === student && shift(claim.event).day === day);
  const data = label(day, decisions, claims);
  const officeMinutes = {};
  for (const claim of claims) {
    const event = shift(claim.event);
    const current = decisions.find(decision => decision.id === claim.id);
    if (current) officeMinutes[event.office] = (officeMinutes[event.office] ?? 0) + current.minutes;
  }
  const used = data.windows;
  const offers = shifts.filter(event => event.day === day).map(event => {
    const history = historyOf(state, student, event.id);
    const proof = history.at(-1);
    const unallocated = proof ? remaining(proof, used) : [];
    return { event: event.id, title: event.title, proofRev: proof?.rev ?? null,
      unallocated, minutes: count(unallocated) };
  });
  const jointReferences = (state.joints ?? [])
    .filter(joint => joint.student === student && shift(joint.event).day === day)
    .map(joint => {
      const award = latestAward(joint);
      return { id: joint.id, kind: 'joint', title: shift(joint.event).title,
        start: joint.start, end: joint.end, decision: award ? 'joint-issued' : 'joint-pending',
        version: award?.version ?? null };
    });
  return { ...data, student, officeMinutes, offers, jointReferences };
}

function jointReportEntries(state, team, month) {
  const entries = [];
  for (const joint of state.joints ?? []) {
    const event = shift(joint.event);
    if (!event.partners?.includes(team.id) || !event.day.startsWith(month)) continue;
    const proof = historyOf(state, joint.student, joint.event).at(-1);
    const award = latestAward(joint);
    const myReview = latestReview(joint, team.id);
    const lead = event.partners[0];
    const counted = Boolean(award && team.id === lead);
    const awardStale = Boolean(award && award.parties.some(party =>
      party.org === team.id && party.reviewVersion !== myReview?.version));
    const proofGap = Boolean(myReview && proof && myReview.proofRev < proof.rev);
    const bothReviewed = event.partners.every(org => latestReview(joint, org));
    const outcome = award
      ? (awardStale ? 'joint-stale' : 'joint-issued')
      : bothReviewed ? 'joint-ready' : myReview ? 'joint-reviewing' : 'joint-pending';
    entries.push({
      id: joint.id,
      kind: 'joint',
      day: event.day,
      event: event.title,
      student: joint.student,
      reviewed: myReview?.version ?? null,
      outcome,
      evidenceVersion: proof?.rev ?? null,
      awaitingCorrection: proofGap || awardStale,
      // 共同认定的同一批工时只在牵头组织清册累计一次，另一本清册保留共同办理行但不重复计时。
      minutes: counted ? award.minutes : 0,
      jointMinutes: award?.minutes ?? 0,
      ownReviewMinutes: myReview?.minutes ?? 0,
      shared: true,
      counted,
      attributedTo: lead,
      partners: event.partners,
    });
  }
  return entries;
}

export function organizationReport(state, group, month) {
  const team = office(group);
  const collection = state.claims.filter(claim => {
    const event = shift(claim.event);
    return event.office === team.id && event.day.startsWith(month);
  });
  const entries = collection.map(claim => {
    const versions = historyOf(state, claim.student, claim.event);
    const proof = versions.at(-1);
    const decision = claim.decisions.at(-1);
    const event = shift(claim.event);
    return {
      id: claim.id,
      kind: 'claim',
      day: event.day,
      event: event.title,
      student: claim.student,
      reviewed: decision?.version ?? null,
      outcome: decision?.status ?? 'pending',
      evidenceVersion: proof.rev,
      awaitingCorrection: Boolean(decision && decision.proof.rev < proof.rev),
      minutes: decision?.minutes ?? 0,
    };
  });
  entries.push(...jointReportEntries(state, team, month));
  entries.sort((a, b) => a.day.localeCompare(b.day) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  return {
    team,
    month,
    entries,
    pending: entries.filter(row => row.kind !== 'joint' && row.outcome === 'pending').length,
    jointPending: entries.filter(row => row.kind === 'joint' && row.outcome !== 'joint-issued' && row.outcome !== 'joint-stale').length,
    toReconcile: entries.filter(row => row.awaitingCorrection).length,
    minutes: entries.reduce((sum, row) => sum + row.minutes, 0),
    jointMinutes: entries.filter(row => row.kind === 'joint').reduce((sum, row) => sum + row.jointMinutes, 0),
    countedJointMinutes: entries.filter(row => row.kind === 'joint').reduce((sum, row) => sum + row.minutes, 0),
  };
}

export function auditTsv(report) {
  const caption = ['申请', '服务日期', '活动', '志愿者', '最近核验', '当前证明', '工时分钟'];
  const lines = report.entries.map(row => [row.id, row.day, row.event, row.student,
    row.reviewed ?? '待核验', row.evidenceVersion, row.minutes]);
  return [caption, ...lines].map(record => record.join('\t')).join('\n') + '\n';
}
