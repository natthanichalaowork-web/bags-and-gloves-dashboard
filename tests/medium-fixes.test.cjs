'use strict';
// Medium fixes from the 25 December audit: unique task keys, "Waiting review" and person filters on the board,
// live lead numbers, and like-for-like Shopee comparisons. Synthetic data only; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {TASK_HEAD, task, plain, day, signedIn} = require('./_harness.cjs');

const LEADS = {year: 2026, totalLeads: 918, kpi: {notStarted: false, leads: {value: 7, month: '2026-12', ytd: 80, score: 1, target: '70–84 / month'}},
  sales: {stages: {New: 10, Contacted: 5, Qualified: 8, Quotation: 3, Won: 2, Lost: 4}, needsFollowUp: 6}};
const withTasks = rows => ({tasks: reply => reply({ok: true, rows: [TASK_HEAD, ...rows]})});

test('two tasks with the same name, project and person each open their own task', async () => {
  const p = signedIn({answers: withTasks([task('Twin', 'Natthanicha', 'To do', day(2)), task('Twin', 'Natthanicha', 'Doing', day(9)), task('Solo', 'Natthanicha', 'To do', day(3))])});
  await p.settle();
  const twins = plain(p.run('TASKS.filter(t => t.title === "Twin").map(t => [taskKey(t), t.due])'));
  assert.equal(twins.length, 2);
  assert.notEqual(twins[0][0], twins[1][0]);
  p.run('renderBoard()');
  const keys = [...p.$('#board').innerHTML.matchAll(/data-tk="([^"]*)"/g)].map(m => m[1]);
  assert.equal(new Set(keys).size, keys.length, 'every card has its own key');
  for (const [key, due] of twins) { p.run(`openTask(taskByKey(${JSON.stringify(key)}))`); assert.equal(p.run('taskByKey(openTaskKey).due'), due); }
  assert.equal(p.run('taskByKey("no such key")'), undefined);
});
test('a task with an id keeps that id as its key, so it survives a reorder', async () => {
  const p = signedIn({answers: withTasks([task('Linked', 'Prateap', 'To do', day(2), 'D9')])}); await p.settle();
  assert.equal(p.run('taskKey(TASKS.find(t => t.title === "Linked"))'), 'D9');
});

test('"Waiting review" opens only the tasks waiting for review or approval', async () => {
  const p = signedIn({answers: withTasks([task('A-review', 'Natthanicha', 'Review', day(2)), task('B-approval', 'Natthanicha', 'Waiting approval', day(3)), task('C-todo', 'Natthanicha', 'To do', day(2)),
    task('D-done', 'Natthanicha', 'Done', day(2)), task('E-doing', 'Prateap', 'In progress', day(2))])});
  await p.settle();
  assert.match(p.$('#myday').innerHTML, /data-board="review"[^>]*><b>2<\/b>/, 'the counter counts review and approval and opens the review filter');
  p.run('openBoard("review")');
  const html = p.$('#board').innerHTML + p.$('#boardExtraWrap').innerHTML;
  assert.match(html, /A-review/); assert.match(html, /B-approval/);
  assert.doesNotMatch(html, /C-todo|D-done|E-doing/);
  assert.equal(p.run('$("#fWhen").value'), 'review');
  p.run('openBoard("")'); assert.match(p.$('#board').innerHTML, /C-todo/, 'clearing the filter shows everything again');
});
test('picking a person in My day filters the Task board at once, even when the board is opened from the menu', async () => {
  const p = signedIn({answers: withTasks([task('nat-task', 'Natthanicha', 'To do', day(2)), task('pra-task', 'Prateap', 'To do', day(2))])}); await p.settle();
  p.run('renderBoard()'); assert.match(p.$('#board').innerHTML, /nat-task/); assert.match(p.$('#board').innerHTML, /pra-task/);
  p.run('setWho("prateap")');                                              // what the chip click does; no "Open in Task board" press
  assert.match(p.$('#board').innerHTML, /pra-task/); assert.doesNotMatch(p.$('#board').innerHTML, /nat-task/);
  p.run('setWho("")'); assert.match(p.$('#board').innerHTML, /nat-task/);
});

/* ---- Shopee: like with like ---- */
const monthShift = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
function shopeeRows(p, {thru = 10, curDaily = 120, prevDaily = 100} = {}) {
  const cur = p.run('iso(today).slice(0, 7)'), prev = monthShift(cur, -1), rows = [];
  for (let d = 1; d <= 28; d++) rows.push({Date: `${prev}-${String(d).padStart(2, '0')}`, 'Confirmed Sales': String(prevDaily), 'Confirmed Orders': '2'});
  for (let d = 1; d <= thru; d++) rows.push({Date: `${cur}-${String(d).padStart(2, '0')}`, 'Confirmed Sales': String(curDaily), 'Confirmed Orders': '3'});
  return {rows, cur, prev};
}
test('a month in progress is compared with the same days of the month before, not a whole month', async () => {
  const p = signedIn(); await p.settle();
  const {rows} = shopeeRows(p);                                             // 10 days at 120 = 1,200 now; the month before had 28 days at 100 = 2,800
  p.run(`HUB.shopee = [${JSON.stringify(rows)}, [], []]; applyShopee(...HUB.shopee)`);
  const last = plain(p.run('PERF.shopeeMonthly.at(-1)'));
  assert.equal(last.partial, true); assert.equal(last.thru, 10); assert.equal(last.sales, 1200);
  const cmp = plain(p.run('shopeeCompare()'));
  assert.equal(cmp.kind, 'sameDays'); assert.equal(cmp.days, 10); assert.equal(cmp.prev.sales, 1000);
  assert.equal(p.run('shopeePct(shopeeCompare())'), '+20', 'up 20% like for like; against the whole month it would read -57%');
  p.run('renderKpis()'); assert.match(p.$('#kpis').innerHTML, /same 10 days/); assert.match(p.$('#kpis').innerHTML, /\+20%/);
  p.run('renderOverview()'); assert.match(p.$('#stats').innerHTML, /first 10 days/);
  p.run('renderPerf()'); assert.match(p.$('#perf').innerHTML, /first 10 days/); assert.match(p.$('#perf').innerHTML, /Month in progress/);
});
test('a finished month is still compared with the whole month before', async () => {
  const p = signedIn(); await p.settle();
  p.run('PERF.shopeeMonthly = [{m:"Aug",sales:100,orders:1},{m:"Sep",sales:150,orders:1}]; HUB.shopee = null');
  const cmp = plain(p.run('shopeeCompare()')); assert.equal(cmp.kind, 'full'); assert.equal(p.run('shopeePct(shopeeCompare())'), '+50');
});
test('without daily rows for the earlier month, only complete months are compared', async () => {
  const p = signedIn(); await p.settle();
  p.run('PERF.shopeeMonthly = [{m:"Aug",sales:100,orders:1},{m:"Sep",sales:200,orders:1},{m:"Oct",ym:iso(today).slice(0,7),sales:50,orders:1,partial:true,thru:5}]; HUB.shopee = null');
  const cmp = plain(p.run('shopeeCompare()')); assert.equal(cmp.kind, 'fullMonths'); assert.deepEqual([cmp.cur.m, cmp.prev.m], ['Sep', 'Aug']);
  assert.equal(p.run('shopeePct(shopeeCompare())'), '+100');
});

/* ---- Leads: live numbers ---- */
test('lead numbers come from the live lead feed, not the September snapshot', async () => {
  const p = signedIn({answers: {leads: reply => reply({ok: true, data: LEADS})}}); await p.settle();
  p.run('applyHub(' + JSON.stringify({asOf: '2026-09-30', perf: {leads: {total: 149, line: 137, web: 12, graded: 12, gradeB: 11, quotes: 0, won: 0, slaOverdue: 136}}}) + ')');
  p.run('loadLeadsLive(true)'); await p.settle();
  assert.deepEqual(plain(p.run('[PERF.leadsLive, PERF.leads.total, PERF.leads.month.qualified, PERF.leads.month.ytd, PERF.leads.open, PERF.leads.slaOverdue, PERF.leads.won]')), [true, 918, 7, 80, 26, 6, 2]);
  p.run('renderOverview()');
  assert.match(p.$('#stats').innerHTML, /Qualified leads · Dec/); assert.match(p.$('#stats').innerHTML, />7</); assert.doesNotMatch(p.$('#stats').innerHTML, /Sep leads|149/);
  p.run('renderKpis()'); assert.match(p.$('#kpis').innerHTML, /6 of 26 open leads/);
  assert.match(p.$('#kpis').innerHTML, /Qualified leads · Dec/); assert.match(p.$('#kpis').innerHTML, /Target 70–84 \/ month · scored when the month is complete/); assert.match(p.$('#kpis').innerHTML, /In progress/);
  assert.doesNotMatch(p.$('#kpis').innerHTML, /A\/B-graded share/, 'the share of all leads ever entered is not shown as a KPI when the live feed is on');
  p.run('applyHub(' + JSON.stringify({asOf: '2026-09-30', perf: {leads: {total: 149, line: 1, web: 1, graded: 1, gradeB: 1, quotes: 0, won: 0, slaOverdue: 1}}}) + ')');
  assert.equal(p.run('PERF.leads.total'), 918, 'saved figures arriving later never put the September snapshot back');
});
test('before the live feed answers, or if it fails, the saved lead figures are labelled as a snapshot', async () => {
  const p = signedIn({answers: {leads: reply => reply({ok: false, error: 'down'})}}); await p.settle();
  p.run('applyHub(' + JSON.stringify({asOf: '2026-09-30', perf: {leads: {total: 149, line: 137, web: 12, graded: 12, gradeB: 11, quotes: 0, won: 0, slaOverdue: 136}}}) + ')');
  p.run('loadLeadsLive(true)'); await p.settle();
  p.run('renderOverview()'); assert.match(p.$('#stats').innerHTML, /Sep leads/); assert.equal(p.run('PERF.leadsLive'), false);
});
test('signing out forgets the live lead numbers', async () => {
  const p = signedIn({answers: {leads: reply => reply({ok: true, data: LEADS})}}); await p.settle();
  p.run('loadLeadsLive(true)'); await p.settle(); assert.equal(p.run('PERF.leads.total'), 918);
  p.run('signOut()'); assert.deepEqual(plain(p.run('[PERF.leads, HUB.leadsLive]')), [null, null]);
});
