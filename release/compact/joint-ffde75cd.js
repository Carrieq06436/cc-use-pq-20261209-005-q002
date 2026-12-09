import { e as element, b as button, t as title, a as bar, d as status, c as span, m as minutes, o as operation, f as field, s as select, i as intervals } from './forms-62272f12.js';

const zoneText = {
  'joint-ready': '双方已核对 · 可签发',
  occupied: '与独立凭证重叠 · 不能认定',
  'await-community': '图书馆已确认 · 待社区组核对',
  'await-library': '社区组已确认 · 待图书馆核对',
  unverified: '双方均未核对',
  'proof-out': '当前证明未覆盖',
};
const jointStateText = {
  'joint-pending': '待双方提交核验范围',
  'joint-reviewing': '一方已提交，等待另一方',
  'joint-ready': '双方范围齐备，可签发共同认定',
  'joint-issued': '共同认定已签发',
  'joint-stale': '核验有更新，共同认定需重新签发',
};

function clock(point) {
  return String(Math.floor(point / 60)).padStart(2, '0') + ':' + String(point % 60).padStart(2, '0');
}

function segmentEditor(panel, party) {
  const rows = element('div', { class: 'seg-rows' });
  function addRow(start = '', end = '') {
    const index = rows.children.length + 1;
    const startInput = element('input', {
      type: 'number', min: '0', max: '1440', step: '1', inputmode: 'numeric',
      'aria-label': party.title + '第' + index + '段开始分钟', value: start,
    });
    const endInput = element('input', {
      type: 'number', min: '0', max: '1440', step: '1', inputmode: 'numeric',
      'aria-label': party.title + '第' + index + '段结束分钟', value: end,
    });
    const row = element('div', { class: 'seg-row' },
      element('span', { class: 'seg-index', 'aria-hidden': 'true' }, '第 ' + index + ' 段'),
      field('开始分钟', startInput), field('结束分钟', endInput),
      button('删除此段', () => row.remove()));
    rows.append(row);
  }
  if (party.review?.segments?.length) party.review.segments.forEach(segment => addRow(segment.start, segment.end));
  else addRow();
  const addButton = button('添加一段', () => addRow(), '');
  panel.append(element('div', { class: 'seg-editor' },
    element('p', { class: 'caption' }, '按当日零时起的分钟数填写本方实际核对的区段，端点相接不算重叠。'),
    rows, bar(addButton)));
  return {
    collect() {
      return [...rows.querySelectorAll('.seg-row')].map(row => {
        const inputs = row.querySelectorAll('input');
        return { start: Number(inputs[0].value), end: Number(inputs[1].value) };
      }).filter(segment => Number.isFinite(segment.start) && Number.isFinite(segment.end) &&
        segment.end > segment.start);
    },
  };
}

function zoneLedger(record) {
  const rows = record.zones.map(zone => {
    const note = zoneText[zone.state] ?? zone.state;
    const refs = zone.occupied.length ? '（' + zone.occupied.join('、') + '）' : '';
    return element('tr', {
      'data-zone-start': zone.start, 'data-zone-end': zone.end, 'data-state': zone.state,
      class: 'zone-' + zone.state,
    }, [
      element('td', {}, clock(zone.start) + '–' + clock(zone.end)),
      element('td', { class: zone.library ? 'mark-yes' : 'mark-no' },
        zone.library ? (zone.libraryStale ? '已核对（旧版）' : '已核对') : '—'),
      element('td', { class: zone.community ? 'mark-yes' : 'mark-no' },
        zone.community ? (zone.communityStale ? '已核对（旧版）' : '已核对') : '—'),
      element('td', {}, note + refs),
    ]);
  });
  const band = element('div', { class: 'joint-band', 'aria-hidden': 'true' });
  const span0 = record.requested.start;
  const extent = record.requested.end - span0;
  for (const zone of record.zones) {
    band.append(element('span', {
      class: 'band-' + zone.state,
      style: 'left:' + ((zone.start - span0) / extent * 100) + '%;width:' + ((zone.end - zone.start) / extent * 100) + '%',
      title: clock(zone.start) + '–' + clock(zone.end) + ' ' + (zoneText[zone.state] ?? ''),
    }));
  }
  return element('section', { class: 'paper', id: 'joint-zones' },
    element('h2', {}, '核验区段对照'),
    element('p', { class: 'caption' }, '同一申请上逐段显示双方核对情况；只有双方都核对、且未被独立凭证占用的区段可签发共同认定。'),
    band,
    element('div', { class: 'tablebox' },
      element('table', {},
        element('thead', {}, element('tr', {},
          ['时段', '图书馆', '社区组', '区段状态 / 原因'].map(value => element('th', { scope: 'col' }, value)))),
        element('tbody', {}, rows))),
    record.awardable.minutes
      ? status('当前可共同认定 ' + minutes(record.awardable.minutes) +
        (record.awardable.blockers.length ? '；被独立凭证占用：' + record.awardable.blockers.join('、') : ''))
      : status('当前没有可签发的共同区段', 'alert'));
}

function partyPanel(context, record, party, output) {
  const panel = element('section', { class: 'paper joint-party', 'data-joint-panel': party.org },
    element('h2', {}, party.title + ' · 核验范围'),
    element('p', { class: 'caption' }, '办理人 ' + party.officer + '；' +
      (party.review ? '已提交 v' + party.review.version + '（证明 v' + party.review.proofRev + '，' +
        minutes(party.review.minutes) + '）' : '尚未提交本方范围') +
      (party.valid ? '' : '；部分区段已不受新版证明覆盖，需重新确认')));
  const editor = segmentEditor(panel, party);
  const note = element('textarea', { rows: 2, maxlength: 240, 'aria-label': party.title + '核验说明' });
  const action = operation(context, '提交' + party.title + '核验范围', output, async key => {
    const segments = editor.collect();
    if (!segments.length) throw Error('请填写至少一段有效的时间范围');
    await context.write('/api/joints/' + record.id + '/review', {
      actor: party.officer, version: party.review?.version ?? 0, proofRev: record.proof.rev,
      segments, note: note.value,
    }, key);
    if (context.active()) await context.open('joint', record.id);
  });
  note.addEventListener('input', action.reset);
  panel.append(field('核验说明', note), action.control, output);
  return panel;
}

function issuePanel(context, record, output) {
  const actor = select('共同认定签发方', record.parties.map(party => ({ id: party.officer, title: party.title + '（' + party.officer + '）' })));
  const note = element('textarea', { rows: 2, maxlength: 240, 'aria-label': '共同认定签发说明' });
  const action = operation(context, '签发共同认定', output, async key => {
    await context.write('/api/joints/' + record.id + '/issue', {
      actor: actor.value, note: note.value,
    }, key);
    if (context.active()) await context.open('joint', record.id);
  });
  note.addEventListener('input', action.reset);
  const ready = record.parties.every(party => party.review && party.valid);
  return element('section', { class: 'paper', id: 'joint-issue' },
    element('h2', {}, '共同认定签发'),
    element('p', { class: 'caption' }, '双方范围齐备且核验仍对应当前证明后，按区段交集扣除独立服务占用签发一版共同凭证。'),
    bar(field('签发组织', actor), field('签发说明', note)),
    action.control, output,
    !ready ? status('尚不能签发：需两家组织都提交且无失效区段', 'alert') : null);
}

function awardSection(record) {
  const award = record.award;
  if (!award) return element('section', { class: 'paper', id: 'joint-certificate' },
    element('h2', {}, '共同认定凭证'), status('尚未签发共同认定'));
  const partyBlocks = award.parties.map(party => element('section', { class: 'paper extra' },
    element('h3', {}, party.title + ' 实际确认时段 · 核验 v' + party.reviewVersion + '（证明 v' + party.proofRev + '）'),
    intervals(party.segments),
    element('p', { class: 'caption' }, party.note)));
  const unresolved = (award.unresolved ?? []).map(zone =>
    element('li', {}, clock(zone.start) + '–' + clock(zone.end) + '：' +
      (zoneText[zone.state] ?? zone.state) + (zone.occupied.length ? '（凭证 ' + zone.occupied.join('、') + '）' : '')));
  return element('section', { class: 'paper', id: 'joint-certificate' },
    element('h2', {}, '共同认定凭证 v' + award.version),
    status('已签发 · 共同认定 ' + minutes(award.minutes) + ' · 签发人 ' + award.issuedBy),
    element('p', {}, '最终共同区段：'), intervals(award.segments),
    award.blockers.length ? status('已扣除独立凭证占用：' + award.blockers.join('、'), 'alert') : null,
    bar(element('a', {
      href: '/api/joints/' + record.id + '/certificate?version=' + award.version, download: true,
    }, '下载共同凭证 v' + award.version + '（JSON）')),
    element('h3', {}, '双方实际确认的时段'),
    element('div', { class: 'columns' }, partyBlocks),
    element('h3', {}, '仍不能认定的区段与原因'),
    unresolved.length ? element('ul', { class: 'ranges' }, unresolved) : status('所有申报区段均已认定'),
    element('p', { class: 'caption' }, '签发说明：' + award.note + ' · ' + award.timestamp));
}

async function mountDay(context, record, target) {
  const data = await context.request('/api/students/' + record.student + '/day?day=' + record.event.day);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    element('h2', {}, '同日时间占用'),
    status(data.day + ' · 当日有效认定 ' + minutes(data.activeMinutes)),
    element('ul', { class: 'ranges' }, data.windows.map(item =>
      element('li', {}, clock(item.start) + '–' + clock(item.end) + ' 已被 ' + item.owner + ' 占用'))),
    (data.jointReferences ?? []).length
      ? element('p', { class: 'caption' }, '同日共同申请：' + data.jointReferences.map(item => item.id + '（' + item.decision + '）').join('、'))
      : null);
}

async function render(context) {
  const record = await context.request('/api/joints/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const outputs = record.parties.map(() => element('div', { class: 'joint-output' }));
  const issueOutput = element('div', {});
  const breakdown = element('section', { class: 'paper extra', id: 'joint-day' });
  const dayButton = button('查看同日占用', async () => {
    dayButton.disabled = true;
    try { await mountDay(context, record, breakdown); }
    catch (error) { if (context.active()) breakdown.replaceChildren(status(error.message, 'alert')); }
    finally { dayButton.disabled = false; }
  });
  context.detail.replaceChildren(
    title('共同服务申请 ' + record.id, person.title + ' · ' + record.event.title + ' · ' + record.event.day),
    bar(button('返回档案', () => context.open('home')), button('刷新核验区段', () => context.open('joint', record.id)), dayButton),
    status((jointStateText[record.status] ?? record.status) + ' · 证明 v' + record.proofRev),
    element('section', { class: 'paper' },
      element('h2', {}, '共同申报范围'),
      element('p', {}, span(record.requested) + ' · ' + record.note)),
    zoneLedger(record),
    element('div', { class: 'columns joint-panels' },
      record.parties.map((party, index) => partyPanel(context, record, party, outputs[index]))),
    issuePanel(context, record, issueOutput),
    breakdown,
    awardSection(record),
  );
}

export { render };
