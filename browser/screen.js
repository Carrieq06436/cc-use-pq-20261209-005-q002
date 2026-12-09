const chars = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, character => chars[character]);

const claimStates = { pending: '待核验', accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };
const jointStates = {
  'joint-pending': '共同申请 · 待双方核对',
  'joint-reviewing': '共同核验中',
  'joint-ready': '双方已核对 · 待签发',
  'joint-issued': '共同认定已签发',
  'joint-stale': '共同认定待重新签发',
};

export function summaryRows(rows, joints = []) {
  const claimRows = rows.map(row => `<tr>
    <td><button type="button" data-claim="${row.id}">${row.id}</button></td>
    <td>${escape(row.event.title)}</td>
    <td>${escape(row.event.day)}</td>
    <td>${claimStates[row.status]}</td>
    <td>${row.minutes} 分钟</td>
    <td>${row.needsReview ? '证明有新版' : 'v' + row.proofRev}</td>
  </tr>`).join('');
  const jointRows = joints.map(row => `<tr class="joint-row" data-joint-row="${row.id}">
    <td><button type="button" data-joint="${row.id}">${row.id}</button></td>
    <td>${escape(row.event.title)}</td>
    <td>${escape(row.event.day)}</td>
    <td>${jointStates[row.status]}${row.status === 'joint-reviewing' ? ' · ' + row.reviewedBy + '/' + row.partnerCount : ''}</td>
    <td>${row.minutes ? row.minutes + ' 分钟' : '—'}</td>
    <td>v${row.proofRev} · ${row.reviewedBy}/${row.partnerCount} 方</td>
  </tr>`).join('');
  if (!rows.length && !joints.length) return '<tr><td colspan="6">这个档案还没有申请</td></tr>';
  return claimRows + jointRows;
}

export function screen({ data, mode, catalog, student }) {
  const options = catalog.people.map(item =>
    `<option value="${item.id}"${item.id === student ? ' selected' : ''}>${escape(item.title)}</option>`).join('');
  const state = JSON.stringify({ student, catalog }).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>校园志愿工时核验台</title>
<link rel="stylesheet" href="/hours.css">
</head>
<body>
<header class="banner"><a href="/">校园志愿工时核验台</a></header>
<main>
<form id="select-person" action="/" method="get">
  <input type="hidden" name="mode" value="${mode}">
  <label>志愿者 <select name="student">${options}</select></label>
  <button>查看档案</button>
</form>
<p id="feedback" role="status"></p>
<section id="summary" aria-labelledby="summary-title">
  <div class="headerline"><h1 id="summary-title">我的工时档案</h1>
    <div class="buttons"><button id="apply" type="button" class="primary">登记工时</button>
    <button id="upload" type="button">收录出勤</button>
    <button id="report" type="button">月度凭证</button>
    <button id="office" type="button">组织清册</button></div>
  </div>
  <p>2026 年 11 月有效工时 <strong id="total">${data.summary.minutes}</strong> 分钟</p>
  <div class="tablebox"><table>
  <thead><tr><th>申请</th><th>活动</th><th>服务日</th><th>状态</th><th>认定</th><th>证明</th></tr></thead>
  <tbody id="records">${summaryRows(data.claims, data.joints)}</tbody>
  </table></div>
  <p class="caption">带 J 编号的是两家组织共同服务申请，双方分别提交核验范围后才可签发共同认定。</p>
</section>
<section id="detail" aria-label="工时办理" hidden></section>
</main>
<script id="initial" type="application/json">${state}</script>
<script type="module" src="/scripts/${mode}/home.js"></script>
</body>
</html>`;
}
