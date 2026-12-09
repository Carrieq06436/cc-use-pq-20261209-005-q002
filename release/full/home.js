const selection = JSON.parse(document.querySelector('#initial').textContent);
const summary = document.querySelector('#summary');
const detail = document.querySelector('#detail');
const feedback = document.querySelector('#feedback');
const list = {
  submit: () => Promise.resolve().then(function () { return submit; }),
  inspect: () => Promise.resolve().then(function () { return inspect; }),
  joint: () => Promise.resolve().then(function () { return joint; }),
  report: () => Promise.resolve().then(function () { return report; }),
  office: () => Promise.resolve().then(function () { return officeView; }),
};
const states$1 = { pending: '待核验', accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };
const jointStates = {
  'joint-pending': '共同申请 · 待双方核对',
  'joint-reviewing': '共同核验中',
  'joint-ready': '双方已核对 · 待签发',
  'joint-issued': '共同认定已签发',
  'joint-stale': '共同认定待重新签发',
};
let controller;
let changed = false;

async function call(path, signal, data) {
  const response = await fetch(path, data === undefined ? { signal } : {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.message), { code: result.code, details: result.details });
  return result;
}

async function reload(read, active) {
  const data = await read('/api/students/' + selection.student);
  if (!active()) return;
  const body = document.querySelector('#records');
  document.querySelector('#total').textContent = data.summary.minutes;
  body.replaceChildren();
  for (const row of data.claims) {
    const line = body.insertRow();
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.claim = row.id;
    control.textContent = row.id;
    line.insertCell().append(control);
    for (const value of [row.event.title, row.event.day, states$1[row.status], row.minutes + ' 分钟',
      row.needsReview ? '证明有新版' : 'v' + row.proofRev]) line.insertCell().textContent = value;
  }
  for (const row of data.joints ?? []) {
    const line = body.insertRow();
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.joint = row.id;
    control.textContent = row.id;
    line.insertCell().append(control);
    const status = jointStates[row.status] + (row.status === 'joint-reviewing' ? ' · ' + row.reviewedBy + '/' + row.partnerCount : '');
    for (const value of [row.event.title, row.event.day, status,
      row.minutes ? row.minutes + ' 分钟' : '—', 'v' + row.proofRev + ' · ' + row.reviewedBy + '/' + row.partnerCount + ' 方']) {
      line.insertCell().textContent = value;
    }
  }
  if (!data.claims.length && !(data.joints?.length)) {
    const line = body.insertRow().insertCell();
    line.colSpan = 6;
    line.textContent = '这个档案还没有申请';
  }
  changed = false;
}

async function enter(view, input) {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const active = () => !signal.aborted;
  const request = (path, payload) => call(path, signal, payload);
  const outbound = view !== 'home';
  summary.hidden = outbound;
  detail.hidden = !outbound;
  detail.dataset.view = 'loading';
  detail.replaceChildren();
  feedback.textContent = changed || outbound ? '正在读取' : '';
  try {
    if (outbound) {
      const extension = await list[view]();
      if (!active()) return;
      await extension.render({ ...selection, detail, active, request, open, input,
        write(path, payload, requestId) {
          changed = true;
          return request(path, { ...payload, request: requestId });
        },
      });
    } else if (changed) {
      await reload(request, active);
    }
    if (!active()) return;
    detail.dataset.view = view;
    feedback.textContent = '';
    performance.mark('hours:' + view + ':ready');
  } catch (error) {
    if (!active()) return;
    feedback.textContent = error.message;
    detail.dataset.view = 'error';
  }
}

function open(view, input) {
  const hash = view === 'home' ? '#home' : '#' + view + (input ? '/' + input : '');
  if (location.hash !== hash) history.pushState(null, '', hash);
  return enter(view, input);
}

function follow() {
  const claim = location.hash.match(/^#inspect\/(H[1-9]\d*)$/);
  if (claim) return enter('inspect', claim[1]);
  const joint = location.hash.match(/^#joint\/(J[1-9]\d*)$/);
  if (joint) return enter('joint', joint[1]);
  if (location.hash === '#report' || location.hash === '#office') return enter(location.hash.slice(1));
  if (location.hash === '#submit/apply' || location.hash === '#submit/upload') {
    return enter('submit', location.hash.split('/')[1]);
  }
  return enter('home');
}

summary.addEventListener('click', event => {
  const jointKey = event.target.closest('[data-joint]')?.dataset.joint;
  if (jointKey) return open('joint', jointKey);
  const key = event.target.closest('[data-claim]')?.dataset.claim;
  if (key) return open('inspect', key);
  const button = event.target.closest('button')?.id;
  if (button === 'report' || button === 'office') return open(button);
  if (button === 'apply' || button === 'upload') return open('submit', button);
});
window.addEventListener('popstate', follow);
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    changed = true;
    follow();
  }
});
follow();

function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(item => item != null));
  return node;
}

const button = (title, handler, className) =>
  element('button', { type: 'button', onclick: handler, class: className }, title);
const field = (title, input) => element('label', { class: 'field' }, element('span', {}, title), input);
const status = (message, role = 'status') => element('p', { class: 'status', role }, message);
const bar = (...items) => element('div', { class: 'buttons' }, items);
const time = point => String(Math.floor(point / 60)).padStart(2, '0') + ':' + String(point % 60).padStart(2, '0');
const span = range => time(range.start) + '–' + time(range.end);
const minutes = count => count + ' 分钟';

function select(name, rows) {
  return element('select', { 'aria-label': name },
    rows.map(item => element('option', { value: item.id }, item.title)));
}

function title(name, explanation) {
  return element('header', { class: 'intro' },
    element('h1', {}, name), explanation ? element('p', {}, explanation) : null);
}

function table(columns, rows) {
  return element('div', { class: 'tablebox' },
    element('table', {},
      element('thead', {}, element('tr', {}, columns.map(value => element('th', { scope: 'col' }, value)))),
      element('tbody', {}, rows.map(row => element('tr', {}, row.map(value => element('td', {}, value)))))));
}

function operation(context, caption, output, dispatch) {
  let key = crypto.randomUUID();
  const control = button(caption, async () => {
    control.disabled = true;
    try {
      await dispatch(key);
    } catch (error) {
      if (context.active() && error.name !== 'AbortError') {
        output.replaceChildren(status(error.message, 'alert'));
      }
    } finally {
      control.disabled = false;
    }
  }, 'primary');
  return { control, reset: () => { key = crypto.randomUUID(); } };
}

function intervals(rows) {
  return rows.length
    ? element('ul', { class: 'ranges' }, rows.map(row => element('li', {}, span(row))))
    : status('没有认定区段');
}

async function render$4(context) {
  const upload = context.input === 'upload';
  const event = select('服务活动', context.catalog.shifts);
  const start = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const end = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const rev = element('input', { type: 'number', min: 1, step: 1, value: 1 });
  const note = element('textarea', { rows: 4, maxlength: 240 });
  const details = element('p', { class: 'caption' });
  const output = element('div', {});
  const history = element('div', {});
  let generation = 0;

  async function readProof() {
    const revision = ++generation;
    const params = new URLSearchParams({ student: context.student, event: event.value });
    try {
      const existing = await context.request('/api/evidence?' + params);
      if (!context.active() || revision !== generation) return;
      history.replaceChildren(existing.length
        ? table(['已有证明', '覆盖时间', '说明'], existing.map(row => ['v' + row.rev, span(row), row.note]))
        : status('尚无出勤证明'));
      if (upload) rev.value = (existing[0]?.rev ?? 0) + 1;
    } catch (error) {
      if (context.active() && revision === generation) history.replaceChildren(status(error.message, 'alert'));
    }
  }

  function chosenEvent() {
    return context.catalog.shifts.find(item => item.id === event.value);
  }

  function resetSpan() {
    const active = chosenEvent();
    details.textContent = active.day + ' · ' + span(active);
    start.value = active.start;
    end.value = active.end;
    action.reset();
    readProof();
  }

  const action = operation(context, upload ? '录入该版证明' : '提交工时申请', output, async key => {
    if (!start.value || !end.value || (upload && !rev.value)) throw Error('请填写时间区间与版本');
    const request = { event: event.value, start: Number(start.value), end: Number(end.value), note: note.value };
    if (upload) {
      const activity = chosenEvent();
      const actor = context.catalog.offices.find(item => item.id === activity.office).officer;
      const reply = await context.write('/api/evidence', {
        ...request, actor, student: context.student, rev: Number(rev.value),
      }, key);
      if (!context.active()) return;
      const labels = { accepted: '证明已收录', older: '已保留较新的证明', duplicate: '证明完全重复' };
      output.replaceChildren(status(labels[reply.result] + ' · v' + reply.proof.rev));
      await readProof();
      action.reset();
    } else {
      const reply = await context.write('/api/students/' + context.student + '/apply', request, key);
      if (context.active()) await context.open('inspect', reply.claim.id);
    }
  });

  event.addEventListener('change', resetSpan);
  for (const input of [start, end, rev, note]) input.addEventListener('input', action.reset);

  context.detail.replaceChildren(
    title(upload ? '收录出勤证明' : '登记工时', '使用当日 0 时起的分钟数填写活动范围。'),
    button('返回档案', () => context.open('home')),
    element('section', { class: 'paper' },
      bar(field('服务活动', event), upload ? field('证明版次', rev) : null), details,
      bar(field('起始分钟', start), field('结束分钟', end)),
      field('办理说明', note), action.control, output),
    history,
  );
  resetSpan();
}

var submit = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$4
});

const labels$1 = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

function latestProof(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '当前出勤证明 v' + record.proof.rev),
    element('p', {}, span(record.proof) + ' · ' + record.proof.note),
    record.needsReview ? status('正式凭证仍保留原证明，当前可复核新版。') : null,
  );
}

function evidence(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '可认定区段'),
    element('p', { id: 'quote' }, minutes(record.candidate.minutes)),
    intervals(record.candidate.segments),
    record.candidate.blockers.length ? status('已被以下申请认定：' + record.candidate.blockers.join('、')) : null,
  );
}

function records(data) {
  return element('section', { class: 'paper', id: 'decision-history' },
    element('h2', {}, '核验历史'),
    data.history.length ? table(['凭证', '结果', '有效工时', '理由'], data.history.map(row => [
      element('a', {
        href: '/api/claims/' + data.id + '/certificate?version=' + row.version,
        download: true,
      }, '下载 v' + row.version),
      labels$1[row.status], minutes(row.minutes), row.note,
    ])) : status('还没有正式凭证'),
  );
}

function confirm(context, record) {
  const choices = [
    { id: 'accepted', title: '认定上列可用工时' },
    { id: 'rejected', title: '不认定' },
  ];
  if (record.status === 'accepted') choices.push({ id: 'withdrawn', title: '撤回认定' });
  const type = select('核验结果', choices);
  const notes = element('textarea', { rows: 3, maxlength: 240 });
  const output = element('div', {});
  const office = context.catalog.offices.find(item => item.id === record.event.office);
  const submit = operation(context, '确认核验', output, async key => {
    const approve = type.value === 'accepted';
    await context.write('/api/claims/' + record.id + '/confirm', {
      actor: office.officer,
      status: type.value,
      version: record.version,
      proofRev: record.proofRev,
      expectedMinutes: approve ? record.candidate.minutes : 0,
      segments: approve ? record.candidate.segments : [],
      note: notes.value,
    }, key);
    if (context.active()) await context.open('inspect', record.id);
  });
  type.addEventListener('change', submit.reset);
  notes.addEventListener('input', submit.reset);
  return element('section', { class: 'paper' },
    element('h2', {}, '主管组织核验'), element('p', {}, office.title),
    field('核验结果', type), field('核验说明', notes), submit.control, output,
  );
}

async function render$3(context) {
  const record = await context.request('/api/claims/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const comparison = element('section', { class: 'paper extra' });
  const compare$1 = button('对照两版凭证', async () => {
    compare$1.disabled = true;
    try {
      const { mount } = await Promise.resolve().then(function () { return compare; });
      if (context.active()) await mount(context, record, comparison);
    } catch (error) {
      if (context.active()) comparison.replaceChildren(status(error.message, 'alert'));
    } finally {
      compare$1.disabled = false;
    }
  });
  compare$1.disabled = record.history.length < 2;
  const breakdown = element('section', { class: 'paper', id: 'breakdown' });
  const showDay = button('查看同日分布', async () => {
    showDay.disabled = true;
    try {
      const { mountDay } = await Promise.resolve().then(function () { return dayView; });
      if (context.active()) await mountDay(context, record, breakdown);
    } catch (error) {
      if (context.active()) breakdown.replaceChildren(status(error.message, 'alert'));
    } finally {
      showDay.disabled = false;
    }
  });
  context.detail.replaceChildren(
    title('工时申请 ' + record.id, person.title + ' · ' + record.event.title + ' · ' + record.event.day),
    bar(button('返回档案', () => context.open('home')), button('刷新核验', () => context.open('inspect', record.id))),
    status(labels$1[record.status] + ' · v' + record.version + ' · ' + minutes(record.minutes)),
    element('section', { class: 'paper' },
      element('h2', {}, '申报范围'), element('p', {}, span(record.requested) + ' · ' + record.note)),
    element('div', { class: 'columns' },
      element('div', {}, latestProof(record), evidence(record)),
      confirm(context, record)),
    bar(showDay, compare$1), breakdown, records(record), comparison,
  );
}

var inspect = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$3
});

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

async function mountDay$1(context, record, target) {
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

async function render$2(context) {
  const record = await context.request('/api/joints/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const outputs = record.parties.map(() => element('div', { class: 'joint-output' }));
  const issueOutput = element('div', {});
  const breakdown = element('section', { class: 'paper extra', id: 'joint-day' });
  const dayButton = button('查看同日占用', async () => {
    dayButton.disabled = true;
    try { await mountDay$1(context, record, breakdown); }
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

var joint = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$2
});

async function render$1(context) {
  const period = select('选择月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const record = element('div', { id: 'monthly-lines', 'aria-live': 'polite' });
  let selection = 0;

  async function open() {
    const revision = ++selection;
    try {
      const data = await context.request('/api/students/' + context.student + '/report?month=' + period.value);
      if (!context.active() || selection !== revision) return;
      const days = data.items.map(day => element('section', { class: 'paper' },
        element('h2', {}, day.day + ' · ' + minutes(day.minutes)),
        table(['申请', '活动', '认定区段', '凭证'], day.entries.map(item => [
          item.id, context.catalog.shifts.find(shift => shift.id === item.event).title, intervals(item.segments),
          element('a', {
            href: (item.kind === 'joint' ? '/api/joints/' : '/api/claims/') + item.id +
              '/certificate?version=' + item.version, download: true,
          }, '下载 ' + item.id + ' v' + item.version),
        ]))));
      record.replaceChildren(status('合计 ' + minutes(data.minutes)), ...days);
    } catch (error) {
      if (context.active() && selection === revision) record.replaceChildren(status(error.message, 'alert'));
    }
  }

  period.addEventListener('change', open);
  context.detail.replaceChildren(title('月度工时凭证', '查看当前有效工时及每项认定对应的凭证。'),
    bar(button('返回档案', () => context.open('home')), field('服务月份', period)), record);
  await open();
}

var report = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$1
});

const labels = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回',
  'joint-pending': '共同待双方核对', 'joint-reviewing': '共同核验中',
  'joint-ready': '共同待签发', 'joint-issued': '共同已签发', 'joint-stale': '共同待重新签发' };

function hoursCell(item) {
  if (item.kind !== 'joint') return minutes(item.minutes);
  const detail = item.counted
    ? '共同认定 ' + item.jointMinutes + '，计入本组织清册'
    : '共同认定 ' + item.jointMinutes + '，只计入牵头组织 ' + item.attributedTo;
  return element('span', {}, minutes(item.minutes) + '（本清册新增）',
    element('span', { class: 'caption' }, detail));
}

async function render(context) {
  const office = select('主管组织', context.catalog.offices);
  const month = select('汇总月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const digest = element('div', { 'aria-live': 'polite' });
  let epoch = 0;

  async function fetchOffice() {
    const expected = ++epoch;
    const path = '/api/offices/' + office.value;
    const query = new URLSearchParams({ month: month.value });
    try {
      const report = await context.request(path + '?' + query);
      if (!context.active() || epoch !== expected) return;
      const people = new Map(context.catalog.people.map(person => [person.id, person.title]));
      const rows = report.entries.map(item => [
        button(item.id, () => context.open(item.kind === 'joint' ? 'joint' : 'inspect', item.id)),
        item.day, item.event, people.get(item.student), labels[item.outcome] ?? item.outcome,
        item.awaitingCorrection ? '证明有新版' : 'v' + item.evidenceVersion,
        hoursCell(item),
      ]);
      digest.replaceChildren(
        status('已认定 ' + minutes(report.minutes) + ' · 待核验 ' + report.pending + ' 项 · 有新版 ' + report.toReconcile + ' 项'),
        element('a', { href: path + '/export?' + query, download: true }, '下载组织清册'),
        rows.length ? table(['申请', '日期', '活动', '志愿者', '结果', '当前证明', '工时'], rows) : status('本月没有申请'));
    } catch (error) {
      if (context.active() && epoch === expected) digest.replaceChildren(status(error.message, 'alert'));
    }
  }

  office.addEventListener('change', fetchOffice);
  month.addEventListener('change', fetchOffice);
  context.detail.replaceChildren(title('组织核验清册'),
    bar(button('返回档案', () => context.open('home')), field('主管组织', office), field('汇总月份', month)), digest);
  await fetchOffice();
}

var officeView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render
});

const states = { accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };

function overview(decision) {
  return [decision.version, 'v' + decision.proofRev, states[decision.status], decision.minutes, decision.note];
}

async function mount(context, record, target) {
  if (record.history.length < 2) {
    target.replaceChildren(status('需要先有两份正式凭证'));
    return;
  }
  const options = record.history.map(row => ({ id: row.version, title: 'v' + row.version }));
  const left = select('对照原版', options);
  const right = select('对照新版', options);
  left.value = String(options.at(-1).id);
  right.value = String(options[0].id);
  const results = element('div', { 'aria-live': 'polite' });
  let generation = 0;

  async function compare() {
    const epoch = ++generation;
    const query = new URLSearchParams({ left: left.value, right: right.value });
    try {
      const result = await context.request('/api/claims/' + record.id + '/compare?' + query);
      if (!context.active() || !target.isConnected || epoch !== generation) return;
      results.replaceChildren(
        status('认定净变化 ' + result.change + ' 分钟'),
        table(['票面', '证明', '状态', '分钟', '理由'], [overview(result.earlier), overview(result.later)]),
        element('div', { class: 'columns' },
          element('section', { class: 'paper' }, element('h3', {}, '新增区段'), intervals(result.added)),
          element('section', { class: 'paper' }, element('h3', {}, '减少区段'), intervals(result.removed))),
      );
    } catch (error) {
      if (context.active() && epoch === generation) results.replaceChildren(status(error.message, 'alert'));
    }
  }

  left.addEventListener('change', compare);
  right.addEventListener('change', compare);
  const dismiss = button('关闭凭证对照', () => {
    generation++;
    target.replaceChildren();
  });
  target.replaceChildren(element('h2', {}, '凭证变更'),
    bar(field('原版本', left), field('新版本', right), dismiss), results);
  await compare();
}

var compare = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount
});

function marks(data) {
  if (!data.windows.length) return status('本日还没有生效的核验');
  const start = data.windows[0].start;
  const end = data.windows.at(-1).end;
  const extent = end - start;
  const row = element('div', { class: 'day-band', 'aria-hidden': true });
  for (const segment of data.windows) {
    const width = ((segment.end - segment.start) / extent) * 100;
    const offset = ((segment.start - start) / extent) * 100;
    row.append(element('span', { style: 'left:' + offset + '%;width:' + width + '%' }));
  }
  return element('figure', { class: 'service-day' }, row,
    element('figcaption', {}, '有效时间占用 · ' + time(start) + ' 到 ' + time(end)));
}

function readClaims(context, data) {
  return table(['申请', '活动', '申报时间'], data.references.map(item => [
    button(item.id, () => context.open('inspect', item.id)), item.title, span(item),
  ]));
}

function catalog(data) {
  return table(['活动', '当前证明', '证明内尚未占用的时间'], data.offers.map(item => [
    item.title, item.proofRev ? 'v' + item.proofRev : '无', intervals(item.unallocated),
  ]));
}

async function mountDay(context, record, target) {
  const search = new URLSearchParams({ day: record.event.day });
  const data = await context.request('/api/students/' + record.student + '/day?' + search);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    element('h2', {}, '同日分布'),
    status(data.day + ' · 已认定 ' + minutes(data.activeMinutes)),
    marks(data),
    element('h3', {}, '已有申请'), readClaims(context, data),
    element('h3', {}, '证明剩余时间'), catalog(data),
    bar(button('关闭同日分布', () => target.replaceChildren())),
  );
}

var dayView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mountDay: mountDay
});
