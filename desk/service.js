import { compareClaim } from '../hours/comparison.js';
import { explainDay, organizationReport } from '../hours/reconcile.js';
import { offices, office, people, person, shift, shifts, interval,
  words, conflict, forbidden, invalid, missing, integer, period } from '../hours/rules.js';
import { proofOf, historyOf, recordProof, shareOf, submission } from '../hours/evidence.js';
import { quote, totalOf, count } from '../hours/allocate.js';
import {
  buildLedger, cleanSegments, assertReviewBounds, unresolvedOf,
  isJointEvent, partnerOffices, latestReview, latestAward, reviewState,
} from '../hours/joint.js';

function claimOf(data, id) {
  const claim = data.claims.find(item => item.id === id);
  if (!claim) throw missing('claim', '申请不存在');
  return claim;
}

function jointOf(data, id) {
  const joint = data.joints.find(item => item.id === id);
  if (!joint) throw missing('joint', '共同服务申请不存在');
  return joint;
}

function allow(event, actor) {
  const officers = isJointEvent(event)
    ? event.partners.map(org => office(org).officer)
    : [office(event.office).officer];
  if (!officers.includes(actor)) throw forbidden();
}

function line(data, claim) {
  const current = claim.decisions.at(-1);
  const proof = proofOf(data, claim.student, claim.event);
  return { id: claim.id, student: claim.student, event: shift(claim.event),
    status: current?.status ?? 'pending', minutes: current?.minutes ?? 0,
    version: current?.version ?? 0, proofRev: proof.rev,
    needsReview: Boolean(current && current.proof.rev !== proof.rev) };
}

function awardStale(joint, award) {
  return award.parties.some(party => latestReview(joint, party.org)?.version !== party.reviewVersion);
}

function jointLine(data, joint) {
  const proof = proofOf(data, joint.student, joint.event);
  const award = latestAward(joint);
  const partners = partnerOffices(shift(joint.event)).map(team => {
    const review = latestReview(joint, team.id);
    return { org: team.id, title: team.title, officer: team.officer,
      version: review?.version ?? 0, proofRev: review?.proofRev ?? null, minutes: review?.minutes ?? 0 };
  });
  const reviewed = partners.filter(party => party.version > 0).length;
  let status = 'joint-pending';
  if (award && !awardStale(joint, award)) status = 'joint-issued';
  else if (award) status = 'joint-stale';
  else if (reviewed === partners.length) status = 'joint-ready';
  else if (reviewed > 0) status = 'joint-reviewing';
  return { id: joint.id, kind: 'joint', student: joint.student, event: shift(joint.event),
    status, minutes: award?.minutes ?? 0, version: award?.version ?? 0,
    proofRev: proof.rev, reviewedBy: reviewed, partnerCount: partners.length, partners,
    needsReview: Boolean(award && awardStale(joint, award)) };
}

function presentReview(review) {
  return { org: review.org, officer: review.officer, version: review.version,
    proofRev: review.proofRev, segments: review.segments, minutes: review.minutes,
    note: review.note, timestamp: review.timestamp, proof: review.proof };
}

function presentAward(award) {
  return { version: award.version, status: award.status, segments: award.segments,
    minutes: award.minutes, blockers: award.blockers, reasons: award.reasons,
    unresolved: award.unresolved ?? [], parties: award.parties, issuedBy: award.issuedBy,
    note: award.note, timestamp: award.timestamp };
}

export class HoursDesk {
  constructor(vault, clock = () => new Date()) {
    this.vault = vault;
    this.clock = clock;
  }

  catalog() {
    return structuredClone({ people, shifts, offices });
  }

  home(student) {
    person(student);
    return this.vault.read(state => ({ seq: state.seq,
      claims: state.claims.filter(claim => claim.student === student).map(claim => line(state, claim)),
      joints: state.joints.filter(joint => joint.student === student).map(joint => jointLine(state, joint)),
      summary: totalOf(state, student, '2026-11'),
    }));
  }

  jointBoard(student) {
    person(student);
    return this.vault.read(state => ({
      joints: state.joints.filter(joint => joint.student === student).map(joint => jointLine(state, joint)),
    }));
  }

  proof(student, event) {
    return this.vault.read(state => historyOf(state, student, event).slice().reverse());
  }

  intake(actor, body) {
    const fields = submission(body);
    allow(shift(fields.event), actor);
    return this.vault.post(actor, body.request, ['proof', fields], state => recordProof(state, fields));
  }

  apply(student, body) {
    const who = person(student);
    const event = shift(body.event);
    const fields = { student: who.id, event: event.id, ...interval(body, event), note: words(body.note) };
    return this.vault.post(student, body.request, ['claim', fields], state => {
      shareOf(proofOf(state, student, event.id), fields);
      const existing = state.claims.find(item => item.student === student && item.event === event.id);
      if (existing) throw conflict('duplicate-claim', '已有该场活动的申请', { id: existing.id });
      const claim = { id: 'H' + state.next++, ...fields, created: this.clock().toISOString(), decisions: [] };
      state.claims.push(claim);
      return { claim: line(state, claim) };
    });
  }

  applyJoint(student, body) {
    const who = person(student);
    const event = shift(body.event);
    if (!isJointEvent(event)) throw invalid('joint-event', '该项目不是两家组织共同服务');
    const fields = { student: who.id, event: event.id, ...interval(body, event), note: words(body.note) };
    return this.vault.post(student, body.request, ['joint-apply', fields], state => {
      shareOf(proofOf(state, student, event.id), fields);
      const existing = state.joints.find(item => item.student === student && item.event === event.id);
      if (existing) throw conflict('duplicate-joint', '已有该联合服务的共同申请', { id: existing.id });
      const id = 'J' + (state.jointNext ?? 1);
      state.jointNext = (state.jointNext ?? 1) + 1;
      const joint = { id, ...fields, created: this.clock().toISOString(), reviews: [], awards: [] };
      state.joints.push(joint);
      return { joint: jointLine(state, joint) };
    });
  }

  jointInspect(id) {
    return this.vault.read(state => {
      const joint = jointOf(state, id);
      const ledger = buildLedger(state, joint);
      const award = latestAward(joint);
      const parties = partnerOffices(shift(joint.event)).map(team => {
        const review = latestReview(joint, team.id);
        const status = reviewState(review, ledger.proof, joint);
        return { org: team.id, title: team.title, officer: team.officer,
          review: review ? presentReview(review) : null, valid: status.valid, affected: status.affected };
      });
      return { ...jointLine(state, joint), created: joint.created, note: joint.note,
        requested: { start: joint.start, end: joint.end }, proof: ledger.proof,
        zones: ledger.zones, mutual: ledger.mutual,
        awardable: { segments: ledger.segments, minutes: ledger.minutes,
          blockers: ledger.blockers, reasons: ledger.reasons },
        parties, award: award ? presentAward(award) : null,
        history: joint.awards.slice().reverse(), seq: state.seq };
    });
  }

  reviewJoint(id, actor, body) {
    const version = integer(body.version, 0);
    const proofRev = integer(body.proofRev, 1);
    const note = words(body.note);
    const segments = cleanSegments(body.segments);
    return this.vault.post(actor, body.request,
      [id, 'joint-review', version, proofRev, segments.map(row => [row.start, row.end]), note], state => {
        const joint = jointOf(state, id);
        const event = shift(joint.event);
        const team = partnerOffices(event).find(item => item.officer === actor);
        if (!team) throw forbidden();
        const proof = proofOf(state, joint.student, joint.event);
        if (proofRev !== proof.rev) {
          throw conflict('proof-moved', '出勤证明已更正，请重新读取核验区段', { proofRev: proof.rev });
        }
        const current = latestReview(joint, team.id);
        if (version !== (current?.version ?? 0)) {
          throw conflict('joint-review-moved', '本方核验已变化，请重新读取', { version: current?.version ?? 0 });
        }
        assertReviewBounds(segments, proof, joint);
        const record = { org: team.id, officer: actor, version: (current?.version ?? 0) + 1,
          proofRev: proof.rev, proof: structuredClone(proof), segments,
          minutes: count(segments), note, timestamp: this.clock().toISOString() };
        joint.reviews.push(record);
        return { joint: jointLine(state, joint), review: presentReview(record) };
      });
  }

  issueJoint(id, actor, body) {
    const note = words(body.note);
    return this.vault.post(actor, body.request, [id, 'joint-issue', note], state => {
      const joint = jointOf(state, id);
      const event = shift(joint.event);
      if (!partnerOffices(event).some(team => team.officer === actor)) throw forbidden();
      const ledger = buildLedger(state, joint);
      const missing = event.partners.filter(org => !latestReview(joint, org));
      if (missing.length) {
        throw conflict('joint-parties-missing', '两家组织都提交各自核验范围后才能签发共同认定', { missing });
      }
      const stale = ledger.views.filter(view => view.present && !view.valid);
      if (stale.length) {
        throw conflict('joint-proof-stale', '有一方的核验包含证明更正后不再覆盖的区段，请其重新确认未受影响材料',
          { stale: stale.map(view => ({ org: view.org, affected: view.affected })) });
      }
      if (ledger.minutes === 0) {
        throw conflict('joint-no-award', '双方共同核对且未被独立服务占用的区段为空，暂不能签发共同认定',
          { reasons: ledger.reasons });
      }
      const version = joint.awards.length + 1;
      const parties = event.partners.map(org => {
        const review = latestReview(joint, org);
        return { org, title: office(org).title, officer: review.officer, reviewVersion: review.version,
          proofRev: review.proofRev, segments: review.segments, minutes: review.minutes,
          note: review.note, timestamp: review.timestamp };
      });
      const award = { version, status: 'issued', segments: ledger.segments, minutes: ledger.minutes,
        blockers: ledger.blockers, reasons: ledger.reasons, unresolved: unresolvedOf(ledger),
        parties, issuedBy: actor, note, timestamp: this.clock().toISOString() };
      joint.awards.push(award);
      return { joint: jointLine(state, joint), award: presentAward(award) };
    });
  }

  jointCertificate(id, version) {
    return this.vault.read(state => {
      const joint = jointOf(state, id);
      const selected = joint.awards.find(award => award.version === version);
      if (!selected) throw missing('certificate', '没有此版本的共同认定凭证');
      return { schema: 2, kind: 'joint', claim: id, joint: id, student: person(joint.student),
        event: shift(joint.event), requested: { start: joint.start, end: joint.end }, award: selected };
    });
  }

  inspect(id) {
    return this.vault.read(state => {
      const claim = claimOf(state, id);
      const proof = proofOf(state, claim.student, claim.event);
      const start = Math.max(proof.start, claim.start);
      const end = Math.min(proof.end, claim.end);
      const candidate = end > start ? quote(state, claim, { start, end }) : { segments: [], blockers: [], minutes: 0 };
      return { ...line(state, claim), created: claim.created, note: claim.note,
        requested: { start: claim.start, end: claim.end },
        proof, candidate, history: claim.decisions.slice().reverse(), seq: state.seq };
    });
  }

  confirm(id, actor, body) {
    const { status } = body;
    if (!['accepted', 'rejected', 'withdrawn'].includes(status)) throw invalid('status', '请选择认定结果');
    const version = integer(body.version, 0);
    const proofRev = integer(body.proofRev, 1);
    const expectedMinutes = integer(body.expectedMinutes, 0, 1440);
    if (!Array.isArray(body.segments) || body.segments.length > 70) {
      throw invalid('segments', '须提交已核对的工时区段');
    }
    const segments = body.segments.map(row => ({ start: integer(row?.start, 0, 1440), end: integer(row?.end, 0, 1440) }));
    const note = words(body.note);
    return this.vault.post(actor, body.request, [id, status, version, proofRev, expectedMinutes, segments, note], state => {
      const claim = claimOf(state, id);
      const event = shift(claim.event);
      allow(event, actor);
      const previous = claim.decisions.at(-1);
      const actual = previous?.version ?? 0;
      if (version !== actual) throw conflict('claim-moved', '核验已变化，请重新读取', { version: actual });
      const proof = proofOf(state, claim.student, claim.event);
      if (proofRev !== proof.rev) throw conflict('proof-moved', '出勤证明已更正，请重新核验', { proofRev: proof.rev });
      if (status === 'withdrawn' && previous?.status !== 'accepted') {
        throw conflict('withdraw-state', '只有已认定的工时可撤回');
      }
      if (status === 'accepted' && previous?.status === 'accepted' && previous.proof.rev === proof.rev) {
        throw conflict('same-proof', '此证据已认定，无需再次核验');
      }
      const earned = status === 'accepted' ? quote(state, claim, shareOf(proof, claim))
        : { segments: [], minutes: 0, blockers: [] };
      if (status === 'accepted' && earned.minutes === 0) throw conflict('overlap', '当前区间没有可计入的工时', earned.blockers);
      if (earned.minutes !== expectedMinutes || JSON.stringify(earned.segments) !== JSON.stringify(segments)) {
        throw conflict('allocation-moved', '可认定工时有变化，请重新查看', { minutes: earned.minutes });
      }
      const certificate = { version: version + 1, status, ...earned, officer: actor, note, proof,
        timestamp: this.clock().toISOString() };
      claim.decisions.push(certificate);
      return { claim: line(state, claim), certificate };
    });
  }

  compare(id, left, right) {
    return this.vault.read(state => compareClaim(claimOf(state, id), left, right));
  }

  certificate(id, version) {
    return this.vault.read(state => {
      const claim = claimOf(state, id);
      const selected = claim.decisions.find(decision => decision.version === version);
      if (!selected) throw missing('certificate', '没有此版本的工时凭证');
      return { schema: 1, claim: id, student: person(claim.student), event: shift(claim.event),
        requested: { start: claim.start, end: claim.end }, decision: selected };
    });
  }

  day(student, day) {
    person(student);
    if (!shifts.some(event => event.day === day)) throw missing('day', '该日期没有服务安排');
    return this.vault.read(state => explainDay(state, student, day));
  }

  organization(group, month) {
    office(group);
    period(month);
    return this.vault.read(state => organizationReport(state, group, month));
  }

  report(student, month) {
    person(student);
    period(month);
    return this.vault.read(state => totalOf(state, student, month));
  }
}
