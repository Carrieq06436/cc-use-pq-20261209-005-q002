import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build, useFiles } from '../delivery/files.js';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { sample } from '../desk/demo.js';
import { sampleJoint } from '../desk/demo-joint.js';
import { close, listen, makeServer } from '../desk/http.js';

async function server(t) {
  const dir = await mkdtemp(join(tmpdir(), 'test-joint-http-'));
  const release = join(dir, 'release');
  const desk = new HoursDesk(new Vault(join(dir, 'service.json')), () => new Date('2026-12-08T23:00:00Z'));
  sample(desk);
  sampleJoint(desk);
  const manifest = await build(release);
  const bugs = [];
  const listener = await makeServer(desk, await useFiles(release), { error: issue => bugs.push(issue) });
  const origin = await listen(listener);
  t.after(async () => {
    await close(listener);
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(bugs, []);
  });
  const get = (path, headers) => fetch(origin + path, { headers });
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { get, post, origin, manifest };
}

async function jsonOf(response, code) {
  assert.equal(response.status, code);
  return response.json();
}

test('首页直出联合申请入口，默认紧凑脚本不含联合视图', async t => {
  const { get } = await server(t);
  const html = await (await get('/')).text();
  assert.match(html, /data-joint="J1">J1/);
  assert.match(html, /\/scripts\/compact\/home\.js/);
  assert.doesNotMatch(html, /joint-[0-9a-f]+\.js/);
});

test('联合详情返回逐段台账、双方面板与可签发区段', async t => {
  const { get } = await server(t);
  const record = await jsonOf(await get('/api/joints/J1'), 200);
  assert.equal(record.id, 'J1');
  assert.equal(record.event.id, 'co-service');
  assert.deepEqual(record.event.partners, ['library', 'community']);
  assert.equal(record.parties.length, 2);
  assert.ok(record.zones.some(zone => zone.state === 'occupied' && zone.occupied.includes('H3')));
  assert.equal(record.awardable.minutes, 0);
  assert.equal(record.award, null);
  const missing = await jsonOf(await get('/api/joints/J9'), 404);
  assert.equal(missing.code, 'joint');
});

test('双方核验、证明更正后单方确认未受影响段、签发与凭证下载', async t => {
  const { get, post } = await server(t);
  const badActor = await jsonOf(await post('/api/joints/J1/review', {
    request: 'http-joint-bad-actor-01', actor: 'lin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 600 }], note: '越权',
  }), 403);
  assert.equal(badActor.code, 'officer');

  const lib = await jsonOf(await post('/api/joints/J1/review', {
    request: 'http-joint-lib-review-01', actor: 'qin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 690 }], note: '图书馆前半段',
  }), 200);
  assert.equal(lib.review.version, 1);

  const proof = await jsonOf(await post('/api/evidence', {
    request: 'http-joint-proof-v2-01', actor: 'qin', student: 'jia', event: 'co-service',
    rev: 2, start: 540, end: 690, note: '证明更正',
  }), 200);
  assert.equal(proof.result, 'accepted');

  const moved = await jsonOf(await post('/api/joints/J1/review', {
    request: 'http-joint-com-stale-01', actor: 'tang', version: 0, proofRev: 1,
    segments: [{ start: 600, end: 660 }], note: '用过时票面值',
  }), 409);
  assert.equal(moved.code, 'proof-moved');

  const com = await jsonOf(await post('/api/joints/J1/review', {
    request: 'http-joint-com-review-01', actor: 'tang', version: 0, proofRev: 2,
    segments: [{ start: 600, end: 660 }], note: '只确认未受影响段',
  }), 200);
  assert.equal(com.review.version, 1);

  const issue = await jsonOf(await post('/api/joints/J1/issue', {
    request: 'http-joint-issue-01', actor: 'qin', note: '签发共同认定',
  }), 200);
  assert.equal(issue.award.minutes, 30);
  assert.deepEqual(issue.award.segments, [{ start: 600, end: 620 }, { start: 650, end: 660 }]);

  const certificate = await get('/api/joints/J1/certificate?version=1');
  assert.equal(certificate.status, 200);
  assert.equal(certificate.headers.get('content-disposition'), 'attachment; filename="J1-v1.json"');
  const voucher = await certificate.json();
  assert.equal(voucher.kind, 'joint');
  assert.deepEqual(voucher.award.parties.map(p => p.org), ['library', 'community']);
  assert.ok(voucher.award.unresolved.some(z => z.state === 'occupied'));

  const library = await jsonOf(await get('/api/offices/library?month=2026-12'), 200);
  const community = await jsonOf(await get('/api/offices/community?month=2026-12'), 200);
  assert.equal(library.minutes, 30);
  assert.equal(community.minutes, 0);
  assert.equal(community.jointMinutes, 30);
  const report = await jsonOf(await get('/api/students/jia/report?month=2026-12'), 200);
  assert.equal(report.minutes, 60);
});

test('未齐备时签发返回冲突，重复操作编号保持幂等', async t => {
  const { post } = await server(t);
  const blocked = await jsonOf(await post('/api/joints/J1/issue', {
    request: 'http-joint-early-issue-1', actor: 'qin', note: '太早',
  }), 409);
  assert.equal(blocked.code, 'joint-parties-missing');
  const payload = {
    request: 'http-joint-idem-review-1', actor: 'qin', version: 0, proofRev: 1,
    segments: [{ start: 540, end: 690 }], note: '幂等提交',
  };
  const first = await jsonOf(await post('/api/joints/J1/review', payload), 200);
  const retry = await jsonOf(await post('/api/joints/J1/review', payload), 200);
  assert.equal(retry.replayed, true);
  assert.equal(retry.seq, first.seq);
  const reused = await jsonOf(await post('/api/joints/J1/review', { ...payload, note: '换了说明' }), 409);
  assert.equal(reused.code, 'request-reused');
});
