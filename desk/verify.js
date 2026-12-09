import { person, shift, office } from '../hours/rules.js';
import { identity, submission } from '../hours/evidence.js';
import { count, overlap } from '../hours/allocate.js';
import { JOINT_ID, isJointEvent } from '../hours/joint.js';

const require = (truth, condition) => {
  if (!truth) throw Error('工时档案核验失败：' + condition);
};
const equivalent = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function verifyProofs(evidence) {
  for (const [key, rows] of Object.entries(evidence)) {
    require(Array.isArray(rows) && rows.length, '出勤记录为空');
    let previous = 0;
    for (const entry of rows) {
      require(identity(entry.student, entry.event) === key && entry.rev > previous &&
        equivalent(entry, submission(entry)), '证明编号或时间非法');
      previous = entry.rev;
    }
  }
}

function verifyDecision(state, claim, record, index) {
  require(record.version === index + 1 && record.officer === office(shift(claim.event).office).officer &&
    typeof record.note === 'string' && typeof record.timestamp === 'string' && Number.isFinite(Date.parse(record.timestamp)) &&
    ['accepted', 'rejected', 'withdrawn'].includes(record.status) &&
    Array.isArray(record.segments) && record.minutes === count(record.segments), '核验记录不完整');
  const proofs = state.evidence[identity(claim.student, claim.event)] ?? [];
  require(proofs.some(proof => equivalent(proof, record.proof)), '正式凭证引用的证明已变化');
  if (record.status !== 'accepted') {
    require(!record.segments.length, '未认定凭证占用时长');
    return;
  }
  require(record.minutes > 0, '已认定凭证没有工时');
  let end = Math.max(record.proof.start, claim.start);
  for (const segment of record.segments) {
    require(Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end) &&
      segment.start >= end && segment.end > segment.start &&
      segment.end <= Math.min(record.proof.end, claim.end), '核验区间超出范围或重复');
    end = segment.end;
  }
}

function verifyClaims(state) {
  const ids = new Set();
  const allocations = new Map();
  const cases = new Set();
  for (const claim of state.claims) {
    const entry = shift(claim.event);
    person(claim.student);
    const key = identity(claim.student, claim.event);
    require(!cases.has(key) && !ids.has(claim.id) && /^H[1-9]\d*$/.test(claim.id) &&
      Number(claim.id.slice(1)) < state.next && Number.isInteger(claim.start) &&
      Number.isInteger(claim.end) && claim.start >= entry.start && claim.end <= entry.end &&
      claim.start < claim.end && Array.isArray(claim.decisions), '申请身份或时间非法');
    ids.add(claim.id);
    cases.add(key);
    claim.decisions.forEach((decision, index) => verifyDecision(state, claim, decision, index));
    const latest = claim.decisions.at(-1);
    if (latest?.status !== 'accepted') continue;
    const day = claim.student + '/' + entry.day;
    const list = allocations.get(day) ?? [];
    for (const row of latest.segments) {
      require(!list.some(prior => overlap(row, prior)), '同一志愿者有重复有效工时');
      list.push(row);
    }
    allocations.set(day, list);
  }
  for (const joint of state.joints ?? []) {
    const event = shift(joint.event);
    person(joint.student);
    require(isJointEvent(event), '联合申请引用的项目不是联合服务');
    const latestAward = joint.awards.at(-1);
    if (latestAward?.status !== 'issued') continue;
    const day = joint.student + '/' + event.day;
    const list = allocations.get(day) ?? [];
    for (const row of latestAward.segments) {
      require(!list.some(prior => overlap(row, prior)), '同一志愿者有重复有效工时');
      list.push(row);
    }
    allocations.set(day, list);
  }
}

function verifyJointReview(state, joint, review) {
  const event = shift(joint.event);
  const org = office(review.org);
  require(event.partners.includes(review.org) && review.officer === org.officer, '联合核验方不属于该服务的组织');
  require(Number.isSafeInteger(review.version) && review.version > 0 &&
    Number.isSafeInteger(review.proofRev) && review.proofRev > 0 &&
    typeof review.note === 'string' && typeof review.timestamp === 'string' &&
    Number.isFinite(Date.parse(review.timestamp)), '联合核验记录不完整');
  const proofs = state.evidence[identity(joint.student, joint.event)] ?? [];
  const proof = proofs.find(item => item.rev === review.proofRev);
  require(proof && equivalent(proof, review.proof), '联合核验引用的证明已变化');
  require(Array.isArray(review.segments) && review.segments.length > 0 &&
    review.minutes === count(review.segments), '联合核验区段与工时不一致');
  let position = Math.max(proof.start, joint.start);
  for (const segment of review.segments) {
    require(Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end) &&
      segment.start >= position && segment.end > segment.start &&
      segment.end <= Math.min(proof.end, joint.end), '联合核验区间超出范围或重复');
    position = segment.end;
  }
}

function verifyJoints(state) {
  const ids = new Set();
  for (const joint of state.joints ?? []) {
    require(JOINT_ID.test(joint.id) && !ids.has(joint.id), '联合申请身份非法或重复');
    ids.add(joint.id);
    person(joint.student);
    const event = shift(joint.event);
    require(Number.isInteger(joint.start) && Number.isInteger(joint.end) &&
      joint.start >= event.start && joint.end <= event.end && joint.start < joint.end &&
      typeof joint.note === 'string' && typeof joint.created === 'string' &&
      Array.isArray(joint.reviews) && Array.isArray(joint.awards), '联合申请时间或案卷非法');
    const versions = new Map(event.partners.map(org => [org, 0]));
    for (const review of joint.reviews) {
      verifyJointReview(state, joint, review);
      const expected = (versions.get(review.org) ?? 0) + 1;
      require(review.version === expected, '同一组织的联合核验版本不连续');
      versions.set(review.org, expected);
    }
    joint.awards.forEach((award, index) => {
      require(award.version === index + 1 && award.status === 'issued' &&
        typeof award.note === 'string' && typeof award.issuedBy === 'string' &&
        typeof award.timestamp === 'string' && Number.isFinite(Date.parse(award.timestamp)) &&
        Array.isArray(award.segments) && award.minutes === count(award.segments) &&
        Array.isArray(award.parties) && award.parties.length === event.partners.length, '共同认定凭证不完整');
      let position = joint.start;
      for (const segment of award.segments) {
        require(Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end) &&
          segment.start >= position && segment.end > segment.start && segment.end <= joint.end,
          '共同认定区间超出范围或重复');
        position = segment.end;
      }
      for (const party of award.parties) {
        const review = joint.reviews.find(item => item.org === party.org && item.version === party.reviewVersion);
        require(review && equivalent(review.segments, party.segments) && party.proofRev === review.proofRev,
          '共同认定引用的双方核验记录缺失或被改写');
      }
    });
  }
}

export function audit(state) {
  require(state?.schema === 1 && Number.isSafeInteger(state.seq) && state.seq >= 0 &&
    Number.isSafeInteger(state.next) && state.next > 0 && state.evidence && state.receipts &&
    Array.isArray(state.claims) && Array.isArray(state.joints), '存储格式未知');
  verifyProofs(state.evidence);
  verifyClaims(state);
  verifyJoints(state);
  const seqs = new Set();
  for (const receipt of Object.values(state.receipts)) {
    require(receipt.result && typeof receipt.signature === 'string' &&
      Number.isSafeInteger(receipt.seq) && receipt.seq > 0 && receipt.seq <= state.seq &&
      !seqs.has(receipt.seq), '回执重复或无效');
    seqs.add(receipt.seq);
  }
  require(seqs.size === state.seq, '回执不完整');
}
