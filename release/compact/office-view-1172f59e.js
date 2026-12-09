import { s as select, e as element, t as title, a as bar, f as field, b as button, d as status, m as minutes, g as table } from './forms-62272f12.js';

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

export { render };
