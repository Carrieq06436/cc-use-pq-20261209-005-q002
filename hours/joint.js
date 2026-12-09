import { approvedOf, compress, count, overlap, remaining } from './allocate.js';
import { proofOf } from './evidence.js';
import { invalid, office, shift } from './rules.js';

export const JOINT_ID = /^J[1-9]\d*$/;

export function isJointEvent(event) {
  return Boolean(event && Array.isArray(event.partners) && event.partners.length === 2);
}

export function partnerOffices(event) {
  return event.partners.map(id => office(id));
}

export function latestReview(joint, org) {
  for (let index = joint.reviews.length - 1; index >= 0; index--) {
    if (joint.reviews[index].org === org) return joint.reviews[index];
  }
  return null;
}

export function latestAward(joint) {
  return joint.awards.at(-1) ?? null;
}

export function intersectSegments(left, right) {
  const a = compress(left ?? []);
  const b = compress(right ?? []);
  const result = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start);
    const end = Math.min(a[i].end, b[j].end);
    if (start < end) result.push({ start, end });
    if (a[i].end <= b[j].end) i++;
    else j++;
  }
  return compress(result);
}

export function proofWindow(proof, joint) {
  return { start: Math.max(proof.start, joint.start), end: Math.min(proof.end, joint.end) };
}

export function outsidePieces(segment, window) {
  const pieces = [];
  if (segment.start < window.start) {
    pieces.push({ start: segment.start, end: Math.min(segment.end, window.start) });
  }
  if (segment.end > window.end) {
    pieces.push({ start: Math.max(segment.start, window.end), end: segment.end });
  }
  return pieces.filter(piece => piece.end > piece.start);
}

// 一方提交的核验基于某一版证明；证明更正后，仍被新版票面覆盖的材料不受影响。
export function reviewState(review, proof, joint) {
  if (!review) return { present: false, valid: false, affected: [] };
  const window = proofWindow(proof, joint);
  const affected = review.segments.flatMap(segment =>
    outsidePieces(segment, window).map(piece => ({ ...piece, segmentStart: segment.start, segmentEnd: segment.end })));
  return { present: true, valid: affected.length === 0, affected };
}

export function cleanSegments(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 70) {
    throw invalid('segments', '须提交至少一段已核对的工时区段');
  }
  return input.map(row => ({
    start: Number.isSafeInteger(row?.start) ? row.start : NaN,
    end: Number.isSafeInteger(row?.end) ? row.end : NaN,
  })).map(row => {
    if (!Number.isSafeInteger(row.start) || row.start < 0 || row.start > 1440 ||
      !Number.isSafeInteger(row.end) || row.end < 0 || row.end > 1440) {
      throw invalid('segments', '核验区段须使用 0–1440 的整数分钟');
    }
    return row;
  });
}

export function assertReviewBounds(segments, proof, joint) {
  const window = proofWindow(proof, joint);
  let position = window.start;
  for (const segment of segments) {
    if (segment.end <= segment.start) throw invalid('segments', '核验区段结束分钟须在开始之后');
    if (segment.start < window.start || segment.end > window.end) {
      throw invalid('segments', '核验区段须落在当前证明与申报的交集内');
    }
    if (segment.start < position) throw invalid('segments', '核验区段须按时间顺序排列且互不重叠');
    position = segment.end;
  }
}

function covers(segments, minute) {
  return (segments ?? []).some(segment => segment.start <= minute && segment.end > minute);
}

function mergeZones(zones) {
  const merged = [];
  for (const zone of zones) {
    const last = merged.at(-1);
    const key = item => [item.state, item.occupied.join('|'), item.library, item.community,
      item.libraryStale, item.communityStale].join('::');
    if (last && last.end === zone.start && key(last) === key(zone)) {
      last.end = zone.end;
      last.minutes = last.end - last.start;
    } else {
      merged.push({ ...zone, minutes: zone.end - zone.start });
    }
  }
  return merged;
}

// 把申请窗口切成带状态的可读区段：双方覆盖、单方待核、证明未覆盖与独立凭证占用。
export function buildLedger(state, joint) {
  const event = shift(joint.event);
  const proof = proofOf(state, joint.student, joint.event);
  const window = proofWindow(proof, joint);
  const occupancy = approvedOf(state, joint.student, event.day, joint.id);
  const views = event.partners.map(orgId => {
    const review = latestReview(joint, orgId);
    const state_ = reviewState(review, proof, joint);
    return { org: orgId, office: office(orgId), review, ...state_ };
  });
  const [libraryView, communityView] = views;
  const mutual = libraryView.valid && communityView.valid
    ? intersectSegments(libraryView.review.segments, communityView.review.segments)
    : [];
  const points = new Set([joint.start, joint.end, window.start, window.end]);
  for (const view of views) {
    for (const segment of view.review?.segments ?? []) {
      points.add(segment.start);
      points.add(segment.end);
    }
  }
  for (const item of occupancy) {
    for (const segment of item.segments) {
      points.add(segment.start);
      points.add(segment.end);
    }
  }
  for (const segment of mutual) {
    points.add(segment.start);
    points.add(segment.end);
  }
  const bounds = [...points].filter(point => point >= joint.start && point <= joint.end)
    .sort((left, right) => left - right);
  const rawZones = [];
  for (let index = 0; index < bounds.length - 1; index++) {
    const start = bounds[index];
    const end = bounds[index + 1];
    if (end <= start) continue;
    const minute = (start + end) / 2;
    const inWindow = start >= window.start && end <= window.end;
    const libCover = covers(libraryView.review?.segments, minute);
    const comCover = covers(communityView.review?.segments, minute);
    const occupants = occupancy.filter(item => item.segments.some(segment => overlap({ start, end }, segment)))
      .map(item => item.id);
    let state;
    if (!inWindow) state = 'proof-out';
    else if (occupants.length) state = 'occupied';
    else if (libCover && comCover) state = 'joint-ready';
    else if (libCover) state = 'await-community';
    else if (comCover) state = 'await-library';
    else state = 'unverified';
    rawZones.push({
      start, end, state,
      library: libCover,
      community: comCover,
      libraryStale: libraryView.present && !libraryView.valid && libCover,
      communityStale: communityView.present && !communityView.valid && comCover,
      occupied: occupants,
    });
  }
  const zones = mergeZones(rawZones);
  const award = computeAwardFrom(occupancy, mutual);
  return { proof, window, views, mutual, zones, occupancy, ...award };
}

function computeAwardFrom(occupancy, mutual) {
  const rows = occupancy.flatMap(item => item.segments);
  const segments = compress(mutual.flatMap(piece => remaining(piece, rows)));
  const blockers = occupancy
    .filter(item => item.segments.some(segment => mutual.some(piece => overlap(piece, segment))))
    .map(item => item.id);
  const reasons = occupancy
    .filter(item => item.segments.some(segment => mutual.some(piece => overlap(piece, segment))))
    .map(item => ({
      code: 'occupied-by-independent',
      ref: item.id,
      segments: intersectSegments(mutual, item.segments),
    }));
  return { segments, minutes: count(segments), blockers, reasons };
}

export function computeAward(state, joint) {
  return buildLedger(state, joint);
}

// 凭证快照里保留“仍不能认定”的区段与原因，便于最终凭证回查。
export function unresolvedOf(ledger) {
  return ledger.zones
    .filter(zone => zone.state !== 'joint-ready')
    .map(zone => ({
      start: zone.start, end: zone.end, state: zone.state,
      occupied: zone.occupied,
      library: zone.library, community: zone.community,
      libraryStale: zone.libraryStale, communityStale: zone.communityStale,
      minutes: zone.end - zone.start,
    }));
}

export const zoneLabels = {
  'joint-ready': '双方已核对且未被占用，可签发共同认定',
  occupied: '与已签发的独立/既有凭证重叠，不能重复认定',
  'await-community': '图书馆已核对，仍需社区组核对',
  'await-library': '社区组已核对，仍需图书馆核对',
  unverified: '双方均未核对该区段',
  'proof-out': '当前证明版本未覆盖该区段',
};
