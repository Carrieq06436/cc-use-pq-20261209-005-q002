import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { sample } from '../desk/demo.js';
import { sampleJoint } from '../desk/demo-joint.js';
import { intersectSegments, buildLedger } from '../hours/joint.js';

const clock = () => new Date('2026-12-08T23:00:00Z');
const code = name => error => error.code === name;
let serial = 0;
const request = () => 'joint-test-' + ++serial + '-key';

async function open(t, seeded = true) {
  const folder = await mkdtemp(join(tmpdir(), 'joint-business-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'service.json');
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  if (seeded) sampleJoint(desk);
  return { file, folder, desk };
}

function zoneMap(record) {
  return new Map(record.zones.map(zone => [zone.start + '-' + zone.end, zone]));
}

function happyReviews(desk, { amend = true } = {}) {
  desk.reviewJoint('J1', 'qin', {
    request: request(), actor: 'qin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 690 }], note: '图书馆核对前半段 09:00–11:30',
  });
  if (amend) {
    desk.intake('qin', {
      request: request(), student: 'jia', event: 'co-service', rev: 2,
      start: 540, end: 690, note: '更正：下午安排取消，票面截至 11:30',
    });
  }
  desk.reviewJoint('J1', 'tang', {
    request: request(), actor: 'tang', version: 0, proofRev: amend ? 2 : 1,
    segments: [{ start: 600, end: 660 }], note: '社区组核对上午重叠区段',
  });
  return desk.issueJoint('J1', 'qin', {
    request: request(), actor: 'qin', note: '双方核对一致，扣除独立凭证重叠',
  });
}

test('区段交集是逐分钟相交，端点相接不计', () => {
  assert.deepEqual(intersectSegments([{ start: 540, end: 690 }], [{ start: 600, end: 660 }]),
    [{ start: 600, end: 660 }]);
  assert.deepEqual(intersectSegments([{ start: 600, end: 660 }], [{ start: 660, end: 700 }]), []);
  assert.deepEqual(intersectSegments(
    [{ start: 540, end: 600 }, { start: 700, end: 780 }],
    [{ start: 580, end: 720 }, { start: 760, end: 800 }]),
    [{ start: 580, end: 600 }, { start: 700, end: 720 }, { start: 760, end: 780 }]);
});

test('种子案卷：独立凭证 H3 已签发并在联合台账中标出占用', async t => {
  const { desk } = await open(t);
  const home = desk.home('jia');
  assert.deepEqual(home.claims.find(row => row.id === 'H3').status, 'accepted');
  assert.deepEqual(desk.certificate('H3', 1).decision.segments, [{ start: 620, end: 650 }]);
  assert.equal(desk.certificate('H3', 1).decision.minutes, 30);
  const record = desk.jointInspect('J1');
  assert.equal(record.status, 'joint-pending');
  assert.equal(record.parties.length, 2);
  const occupied = zoneMap(record).get('620-650');
  assert.equal(occupied.state, 'occupied');
  assert.deepEqual(occupied.occupied, ['H3']);
  assert.equal(desk.report('jia', '2026-12').minutes, 30);
  assert.equal(desk.organization('campus', '2026-12').minutes, 30);
  const library = desk.organization('library', '2026-12');
  const community = desk.organization('community', '2026-12');
  assert.equal(library.entries.find(row => row.id === 'J1').outcome, 'joint-pending');
  assert.equal(community.entries.find(row => row.id === 'J1').minutes, 0);
});

test('双方在同一申请分别提交；证明更新后未受影响材料仍可确认；共同认定扣除独立占用', async t => {
  const { desk, file } = await open(t);
  assert.throws(() => desk.reviewJoint('J1', 'lin', {
    request: request(), actor: 'lin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 600 }], note: '无关组织',
  }), code('officer'));
  const lib = desk.reviewJoint('J1', 'qin', {
    request: request(), actor: 'qin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 690 }], note: '图书馆核对前半段',
  });
  assert.equal(lib.review.version, 1);
  desk.intake('qin', {
    request: request(), student: 'jia', event: 'co-service', rev: 2,
    start: 540, end: 690, note: '更正：下午安排取消',
  });
  const refreshed = desk.jointInspect('J1');
  assert.equal(refreshed.parties[0].valid, true);
  assert.deepEqual(refreshed.parties[0].affected, []);
  assert.throws(() => desk.reviewJoint('J1', 'tang', {
    request: request(), actor: 'tang', version: 0, proofRev: 2,
    segments: [{ start: 700, end: 730 }], note: '包含新版票面外区段',
  }), code('segments'));
  const comPayload = {
    request: 'joint-replay-tang-key-01', actor: 'tang', version: 0, proofRev: 2,
    segments: [{ start: 600, end: 660 }], note: '社区组只确认未受影响的上午段',
  };
  const com = desk.reviewJoint('J1', 'tang', comPayload);
  assert.equal(com.review.version, 1);
  const replay = desk.reviewJoint('J1', 'tang', comPayload);
  assert.equal(replay.replayed, true);
  assert.equal(replay.seq, com.seq);
  assert.deepEqual(replay.review, com.review);
  const before = desk.jointInspect('J1');
  const zones = zoneMap(before);
  assert.equal(zones.get('540-600').state, 'await-community');
  assert.equal(zones.get('600-620').state, 'joint-ready');
  assert.equal(zones.get('620-650').state, 'occupied');
  assert.deepEqual(zones.get('620-650').occupied, ['H3']);
  assert.equal(zones.get('650-660').state, 'joint-ready');
  assert.equal(zones.get('660-690').state, 'await-community');
  assert.equal(zones.get('690-840').state, 'proof-out');
  assert.deepEqual(before.awardable.segments, [{ start: 600, end: 620 }, { start: 650, end: 660 }]);
  const issued = desk.issueJoint('J1', 'qin', {
    request: request(), actor: 'qin', note: '双方一致，扣除独立凭证重叠',
  });
  assert.equal(issued.award.version, 1);
  assert.equal(issued.award.minutes, 30);
  assert.deepEqual(issued.award.segments, [{ start: 600, end: 620 }, { start: 650, end: 660 }]);
  assert.deepEqual(issued.award.blockers, ['H3']);
  assert.deepEqual(issued.award.reasons[0].segments, [{ start: 620, end: 650 }]);
  const certificate = desk.jointCertificate('J1', 1);
  assert.equal(certificate.schema, 2);
  assert.deepEqual(certificate.award.parties.map(p => [p.org, p.reviewVersion, p.proofRev, p.segments]), [
    ['library', 1, 1, [{ start: 540, end: 690 }]],
    ['community', 1, 2, [{ start: 600, end: 660 }]],
  ]);
  assert.ok(certificate.award.unresolved.some(zone => zone.state === 'occupied' && zone.occupied.includes('H3')));

  const library = desk.organization('library', '2026-12');
  const community = desk.organization('community', '2026-12');
  const campus = desk.organization('campus', '2026-12');
  const libRow = library.entries.find(row => row.id === 'J1');
  const comRow = community.entries.find(row => row.id === 'J1');
  assert.equal(library.minutes, 30);
  assert.equal(libRow.minutes, 30);
  assert.equal(libRow.counted, true);
  assert.equal(community.minutes, 0);
  assert.equal(comRow.minutes, 0);
  assert.equal(comRow.jointMinutes, 30);
  assert.equal(comRow.counted, false);
  assert.equal(comRow.attributedTo, 'library');
  assert.equal(campus.minutes, 30);
  assert.equal(desk.report('jia', '2026-12').minutes, 60);
  const day = desk.day('jia', '2026-12-02');
  assert.equal(day.activeMinutes, 60);
  assert.deepEqual(day.windows.map(w => [w.start, w.end, w.owner]), [
    [600, 620, 'J1'], [620, 650, 'H3'], [650, 660, 'J1'],
  ]);
  assert.equal(desk.certificate('H3', 1).decision.minutes, 30);

  const restarted = new HoursDesk(new Vault(file), clock);
  assert.equal(restarted.jointCertificate('J1', 1).award.minutes, 30);
  assert.equal(restarted.organization('community', '2026-12').entries.find(r => r.id === 'J1').outcome, 'joint-issued');
});

test('缺少任一方或核验含失效区段时拒绝签发，更正重提后可签发新版', async t => {
  const { desk } = await open(t);
  assert.throws(() => desk.issueJoint('J1', 'qin', {
    request: request(), actor: 'qin', note: '想直接签发',
  }), error => error.code === 'joint-parties-missing' &&
    JSON.stringify(error.details.missing) === JSON.stringify(['library', 'community']));
  desk.reviewJoint('J1', 'qin', {
    request: request(), actor: 'qin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 690 }], note: '图书馆初核',
  });
  desk.intake('qin', {
    request: request(), student: 'jia', event: 'co-service', rev: 2,
    start: 540, end: 600, note: '证明缩短到 10:00',
  });
  desk.reviewJoint('J1', 'tang', {
    request: request(), actor: 'tang', version: 0, proofRev: 2,
    segments: [{ start: 560, end: 600 }], note: '社区组按新票面核对',
  });
  assert.throws(() => desk.issueJoint('J1', 'tang', {
    request: request(), actor: 'tang', note: '尝试签发',
  }), code('joint-proof-stale'));
  assert.throws(() => desk.reviewJoint('J1', 'qin', {
    request: request(), actor: 'qin', version: 0, proofRev: 2,
    segments: [{ start: 540, end: 600 }], note: '版本令牌过期',
  }), code('joint-review-moved'));
  desk.reviewJoint('J1', 'qin', {
    request: request(), actor: 'qin', version: 1, proofRev: 2,
    segments: [{ start: 540, end: 600 }], note: '按更正票面重新确认',
  });
  const issued = desk.issueJoint('J1', 'qin', {
    request: request(), actor: 'qin', note: '重新核对后签发',
  });
  assert.equal(issued.award.minutes, 40);
  assert.deepEqual(issued.award.segments, [{ start: 560, end: 600 }]);
  assert.equal(desk.jointInspect('J1').status, 'joint-issued');
});

test('同一联合活动只有一份申请，非联合项目不能走共同入口', async t => {
  const { desk } = await open(t);
  assert.throws(() => desk.applyJoint('jia', {
    request: request(), event: 'co-service', start: 540, end: 840, note: '重复申请',
  }), error => error.code === 'duplicate-joint' && error.details.id === 'J1');
  assert.throws(() => desk.applyJoint('jia', {
    request: request(), event: 'shelf', start: 540, end: 690, note: '普通项目',
  }), code('joint-event'));
  assert.throws(() => desk.applyJoint('mao', {
    request: request(), event: 'co-service', start: 540, end: 840, note: '没有证明',
  }), code('proof'));
});

test('共同认定占用的时段同样阻止普通单组织申请重复认定，原入口仍可办理', async t => {
  const { desk } = await open(t);
  happyReviews(desk);
  const applied = desk.apply('jia', {
    request: request(), event: 'co-service', start: 600, end: 660, note: '想在重叠时间再报普通申请',
  });
  const id = applied.claim.id;
  assert.equal(id, 'H4');
  const view = desk.inspect(id);
  assert.equal(view.candidate.minutes, 0);
  assert.throws(() => desk.confirm(id, 'qin', {
    request: request(), actor: 'qin', status: 'accepted', version: view.version,
    proofRev: view.proofRev, expectedMinutes: 0, segments: [], note: '重叠',
  }), code('overlap'));
  // 原入口的普通活动 H1 流程不受联合功能影响。
  const h1 = desk.inspect('H1');
  assert.equal(h1.candidate.minutes, 150);
});

test('台账计算在空案卷上不依赖联合数据', () => {
  const state = { joints: [], claims: [], evidence: {} };
  const joint = { id: 'J9', student: 'jia', event: 'co-service', start: 540, end: 840, reviews: [], awards: [] };
  state.evidence['jia/co-service'] = [{
    student: 'jia', event: 'co-service', rev: 1, start: 540, end: 840, note: 'x',
  }];
  const ledger = buildLedger(state, joint);
  assert.equal(ledger.zones.length, 1);
  assert.equal(ledger.zones[0].state, 'unverified');
  assert.equal(ledger.minutes, 0);
});
