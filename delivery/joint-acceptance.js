import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { HoursDesk } from '../desk/service.js';
import { Vault } from '../desk/vault.js';
import { sample } from '../desk/demo.js';
import { sampleJoint } from '../desk/demo-joint.js';
import { makeServer, listen, close } from '../desk/http.js';
import { useFiles } from './files.js';
import { probePage, ready, stats, viewport, conditions } from './measure.js';

const clock = () => new Date('2026-12-08T23:00:00Z');
const KIB = 1024;
const BUDGET = 15 * KIB;

async function waitText(page, text, exact = false) {
  await page.getByText(text, { exact }).first().waitFor({ timeout: 15000 });
}

const folder = await mkdtemp(join(tmpdir(), 'joint-chromium-'));
let browser;
const faults = [];
try {
  const files = await useFiles(join(folder, 'release'));
  const file = join(folder, 'joint.json');
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  sampleJoint(desk);
  const server = await makeServer(desk, files);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const probe = await probePage(browser);
  const { page } = probe;
  page.on('pageerror', error => faults.push(error.message));
  const origin = await listen(server);

  // 1) 真实移动 Chromium 冷开“普通申请”（原入口 H1），直到核验区段可读。
  await page.goto(origin + '/?mode=compact&student=jia');
  await ready(page, 'home');
  const homeStats = await stats(probe, 'home');
  assert.equal(homeStats.viewport, viewport.width);
  assert.equal(homeStats.width, homeStats.viewport, '首页不应横向溢出');
  assert.equal(await page.locator('#total').textContent(), '0');

  await page.getByRole('button', { name: 'H1', exact: true }).click();
  await ready(page, 'inspect');
  await page.getByText('150 分钟', { exact: true }).waitFor();
  const ordinary = await stats(probe, 'inspect');
  const ordinaryTransfer = ordinary.scripts.reduce((sum, item) => sum + item.bytes, 0);
  const entryTransfer = ordinary.scripts.find(item => item.path.endsWith('/home.js'))?.bytes ?? 0;
  const jointLoadedOnOrdinary = ordinary.scripts.some(item => item.path.includes('/joint-'));
  console.log(JSON.stringify({
    stage: 'ordinary-inspect-readable',
    scripts: ordinary.scripts.map(item => ({ file: item.path.split('/').pop(), transferSize: item.bytes })),
    cumulativeTransfer: ordinaryTransfer,
    entryTransfer,
    budget: BUDGET,
    withinBudget: ordinaryTransfer <= BUDGET,
    jointChunkLoaded: jointLoadedOnOrdinary,
    shift: ordinary.shift,
  }, null, 2));
  assert.ok(ordinaryTransfer <= BUDGET,
    '默认入口到核验区段可读累计脚本传输 ' + ordinaryTransfer + ' B 超过 15 KiB');
  assert.ok(!jointLoadedOnOrdinary, '普通单组织流程不应加载共同视图分块');
  assert.deepEqual(faults, []);

  // 2) 回到档案，打开同一份共同申请 J1。
  await page.getByRole('button', { name: '返回档案', exact: true }).click();
  await ready(page, 'home');
  await page.getByRole('button', { name: 'J1', exact: true }).click();
  await ready(page, 'joint');
  await page.locator('#joint-zones').waitFor();
  await waitText(page, '共同服务申请 J1');
  await waitText(page, '双方均未核对');

  // 3) 图书馆（qin）提交前半段 [540,690]。
  const libraryPanel = page.locator('[data-joint-panel="library"]');
  await libraryPanel.getByRole('spinbutton', { name: '图书馆服务组第1段开始分钟' }).fill('540');
  await libraryPanel.getByRole('spinbutton', { name: '图书馆服务组第1段结束分钟' }).fill('690');
  await libraryPanel.getByRole('textbox', { name: '图书馆服务组核验说明' }).fill('图书馆核对前半段 09:00–11:30');
  await libraryPanel.getByRole('button', { name: '提交图书馆服务组核验范围', exact: true }).click();
  await ready(page, 'joint');
  await page.getByText(/已提交 v1（证明 v1，150 分钟）/).waitFor();

  // 4) 另一方核验前，证明更新到 v2（仅裁掉 13:20 之后的收尾）；双方已核对材料均不受影响。
  const proofReply = await fetch(origin + '/api/evidence', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      request: 'joint-accept-proof-v2', actor: 'qin', student: 'jia', event: 'co-service',
      rev: 2, start: 540, end: 800, note: '更正：收尾安排调整，票面截至 13:20',
    }),
  }).then(response => response.json());
  assert.equal(proofReply.result, 'accepted');
  await page.getByRole('button', { name: '刷新核验区段', exact: true }).click();
  await ready(page, 'joint');
  await page.getByText(/一方已提交，等待另一方 · 证明 v2/).waitFor();
  const libraryStillValid = await page.locator('[data-joint-panel="library"] .caption').first().innerText();
  assert.match(libraryStillValid, /已提交 v1（证明 v1，150 分钟）/);
  assert.doesNotMatch(libraryStillValid, /部分区段已不受新版证明覆盖/);

  // 5) 社区组（tang）提交若干不同时段：[600,660] 与独立凭证重叠，另有 [700,730]、[770,800]。
  const communityPanel = page.locator('[data-joint-panel="community"]');
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第1段开始分钟' }).fill('600');
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第1段结束分钟' }).fill('660');
  await communityPanel.getByRole('button', { name: '添加一段', exact: true }).click();
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第2段开始分钟' }).fill('700');
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第2段结束分钟' }).fill('730');
  await communityPanel.getByRole('button', { name: '添加一段', exact: true }).click();
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第3段开始分钟' }).fill('770');
  await communityPanel.getByRole('spinbutton', { name: '社区联络组第3段结束分钟' }).fill('800');
  await communityPanel.getByRole('textbox', { name: '社区联络组核验说明' }).fill('社区组核对上午重叠段与午间两段');
  await communityPanel.getByRole('button', { name: '提交社区联络组核验范围', exact: true }).click();
  await ready(page, 'joint');
  await page.getByText(/已提交 v1（证明 v2，120 分钟）/).waitFor();

  // 6) 学生可见的逐段状态与原因。
  await page.getByText('与独立凭证重叠 · 不能认定（H3）', { exact: true }).waitFor();
  assert.equal(await page.getByText('双方已核对 · 可签发', { exact: true }).count(), 2);
  assert.ok(await page.getByText('图书馆已确认 · 待社区组核对', { exact: true }).count() >= 2);
  assert.ok(await page.getByText('社区组已确认 · 待图书馆核对', { exact: true }).count() >= 2);
  await page.getByText('10:00–10:20', { exact: true }).waitFor();
  await page.getByText('10:50–11:00', { exact: true }).waitFor();
  await page.getByText('11:40–12:10', { exact: true }).waitFor();
  await page.getByText('12:50–13:20', { exact: true }).waitFor();

  // 7) 签发共同认定。
  await page.getByRole('textbox', { name: '共同认定签发说明' }).fill('双方核对一致，扣除独立凭证重叠');
  await page.getByRole('button', { name: '签发共同认定', exact: true }).click();
  await ready(page, 'joint');
  await page.getByText('已签发 · 共同认定 30 分钟 · 签发人 qin', { exact: true }).waitFor();
  await page.getByRole('heading', { name: '共同认定凭证 v1' }).waitFor();
  const certificatePanel = page.locator('#joint-certificate');
  await certificatePanel.getByText('图书馆服务组 实际确认时段 · 核验 v1（证明 v1）').waitFor();
  await certificatePanel.getByText('社区联络组 实际确认时段 · 核验 v1（证明 v2）').waitFor();
  await certificatePanel.getByText('09:00–11:30', { exact: true }).waitFor();
  await certificatePanel.getByText('10:00–11:00', { exact: true }).waitFor();
  await certificatePanel.getByText('11:40–12:10', { exact: true }).waitFor();
  await certificatePanel.getByText('12:50–13:20', { exact: true }).waitFor();
  await certificatePanel.getByText('10:20–10:50：与独立凭证重叠 · 不能认定（凭证 H3）', { exact: true }).waitFor();

  // 8) 同日占用视图：独立凭证与共同认定互不覆盖。
  await page.getByRole('button', { name: '查看同日占用', exact: true }).click();
  await page.getByText('2026-12-02 · 当日有效认定 60 分钟', { exact: true }).waitFor();
  await page.getByText('10:20–10:50 已被 H3 占用', { exact: true }).waitFor();

  // 8b) 学生月度凭证入口能回查共同凭证与独立凭证。
  await page.getByRole('button', { name: '返回档案', exact: true }).first().click();
  await ready(page, 'home');
  await page.getByRole('button', { name: '月度凭证', exact: true }).click();
  await ready(page, 'report');
  await page.getByRole('combobox', { name: '选择月份' }).selectOption('2026-12');
  await page.getByText('合计 60 分钟', { exact: true }).waitFor();
  await page.locator('a[href="/api/joints/J1/certificate?version=1"]').waitFor();
  await page.locator('a[href="/api/claims/H3/certificate?version=1"]').waitFor();

  // 8c) 两组织清册：共同工时只在牵头组织累计一次。
  await page.getByRole('button', { name: '返回档案', exact: true }).click();
  await ready(page, 'home');
  await page.getByRole('button', { name: '组织清册', exact: true }).click();
  await ready(page, 'office');
  await page.getByRole('combobox', { name: '主管组织' }).selectOption('community');
  await page.getByRole('combobox', { name: '汇总月份' }).selectOption('2026-12');
  await page.getByText('已认定 0 分钟 · 待核验 0 项 · 有新版 0 项', { exact: true }).waitFor();
  await page.getByText('共同认定 30，只计入牵头组织 library').waitFor();
  await page.getByRole('combobox', { name: '主管组织' }).selectOption('library');
  await page.getByText('已认定 30 分钟 · 待核验 0 项 · 有新版 1 项', { exact: true }).waitFor();
  await page.getByText('共同认定 30，计入本组织清册').waitFor();

  const jointStats = await stats(probe, 'joint');
  assert.equal(jointStats.width, jointStats.viewport, '移动端页面不应横向溢出');
  assert.deepEqual(faults, []);

  // 9) HTTP 与重启案卷的一致性、清册去重、独立凭证不被覆盖。
  const certificate = await fetch(origin + '/api/joints/J1/certificate?version=1').then(r => {
    assert.equal(r.status, 200);
    return r.json();
  });
  assert.equal(certificate.award.minutes, 30);
  assert.deepEqual(certificate.award.segments, [{ start: 600, end: 620 }, { start: 650, end: 660 }]);
  const communityParty = certificate.award.parties.find(party => party.org === 'community');
  assert.deepEqual(communityParty.segments, [
    { start: 600, end: 660 }, { start: 700, end: 730 }, { start: 770, end: 800 },
  ]);
  const libraryParty = certificate.award.parties.find(party => party.org === 'library');
  assert.deepEqual(libraryParty.segments, [{ start: 540, end: 690 }]);
  const libraryReport = await fetch(origin + '/api/offices/library?month=2026-12').then(r => r.json());
  const communityReport = await fetch(origin + '/api/offices/community?month=2026-12').then(r => r.json());
  const campusReport = await fetch(origin + '/api/offices/campus?month=2026-12').then(r => r.json());
  const studentReport = await fetch(origin + '/api/students/jia/report?month=2026-12').then(r => r.json());
  assert.equal(libraryReport.minutes, 30);
  assert.equal(communityReport.minutes, 0);
  assert.equal(communityReport.jointMinutes, 30);
  assert.equal(campusReport.minutes, 30);
  assert.equal(studentReport.minutes, 60);
  const independent = await fetch(origin + '/api/claims/H3/certificate?version=1').then(r => r.json());
  assert.equal(independent.decision.minutes, 30);
  assert.deepEqual(independent.decision.segments, [{ start: 620, end: 650 }]);

  const restarted = new HoursDesk(new Vault(file), clock);
  assert.equal(restarted.jointCertificate('J1', 1).award.minutes, 30);
  assert.equal(restarted.report('jia', '2026-12').minutes, 60);
  const restartedLib = restarted.organization('library', '2026-12');
  const restartedCom = restarted.organization('community', '2026-12');
  assert.equal(restartedLib.minutes + restartedCom.minutes, 30, '两本组织清册不得把同一批共同工时各算一次');

  const result = {
    chromium: browser.version(), viewport, conditions,
    ordinary: { cumulativeTransfer: ordinaryTransfer, budget: BUDGET, withinBudget: ordinaryTransfer <= BUDGET,
      scripts: ordinary.scripts.map(s => s.path.split('/').pop()), shift: ordinary.shift },
    joint: { scriptBytes: jointStats.scriptBytes, shift: jointStats.shift, at: jointStats.at },
    reports: {
      library: libraryReport.minutes, community: communityReport.minutes,
      communityJointMinutes: communityReport.jointMinutes, campus: campusReport.minutes,
      studentDecember: studentReport.minutes,
    },
    faults,
  };
  console.log(JSON.stringify(result, null, 2));
  await probe.context.close();
  await close(server);
} finally {
  if (browser) await browser.close();
  await rm(folder, { recursive: true, force: true });
}
