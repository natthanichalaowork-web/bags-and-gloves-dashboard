'use strict';
// Items to fix before January 2027: calendar month tags, KPI year scoping, scoring complete months only, private scorecard inputs,
// projects past their end date, and Shopee months that carry a year. Synthetic data only; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadGs, lead, many} = require('./_gs-harness.cjs');
const {plain, day, signedIn, HUB} = require('./_harness.cjs');

/* ---------------- Apps Script ---------------- */
test('calendar: every month tag and every shopping day is an e-commerce event', () => {
  const {classifyEvent_} = loadGs();
  for (const m of ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']) assert.equal(classifyEvent_(`[${m}] Traffic Baseline`), 'ecom', m);
  for (const t of ['1.1', '2.2', '3.3', '4.4', '5.5', '6.6', '7.7', '8.8', '9.9', '10.10', '11.11', '12.12']) assert.equal(classifyEvent_(`[${t}] Pre-heat`), 'ecom', t);
  assert.equal(classifyEvent_('[Tentative 1.1] Flash sale'), 'ecom');
  assert.equal(classifyEvent_('[jan] lower case'), 'ecom');
});
test('calendar: the other rules and the filter for non-marketing events are unchanged', () => {
  const {classifyEvent_} = loadGs();
  assert.deepEqual(['[ADS] Ad 1 + Ad 2', 'PREP — x', '[DESIGN DUE] NOV02 — x', '[LINE Broadcast] x', '[HOUSE] x', '[WOON] x', 'POST — x', 'Marketing Monthly Meeting', '[REVIEW] Month 1'].map(classifyEvent_),
    ['ads', 'prep', 'deadline', 'line', 'house', 'ceo', 'content', 'team', 'review']);
  assert.equal(classifyEvent_('Dentist appointment'), '');
  for (const x of ['[MARKETING] Sync', '[JANITOR] x', '[MAYBE] x', '[DECK] x', '[1.5 kg] gloves']) assert.notEqual(classifyEvent_(x), 'ecom', x + ' is not a month tag');
  assert.equal(classifyEvent_('[September] recap'), 'ecom'); assert.equal(classifyEvent_('[SEPT] recap'), 'ecom');
});

const mix = () => [...many(2, {d1: '10/12/2026'}), ...many(1, {d1: '11/12/2026', ctype: 'B2C consumer'}), lead({d1: '12/12/2026', status: 'Won'}),
  ...many(4, {d1: '05/01/2027'}), lead({d1: '06/01/2027', status: 'Won'}), ...many(70, {d1: '03/02/2027'}), ...many(5, {d1: '02/03/2027'}), ...many(2, {d1: '04/03/2027', ctype: 'B2C consumer'})];

test('KPI year: stages, reasons and follow-ups only count the chosen year', () => {
  const g = loadGs({today: '2027-03-10', leadRows: mix()});
  const y27 = plain(g.leadsReport_(2027)), y26 = plain(g.leadsReport_(2026));
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  assert.equal(sum(y27.sales.stages), 4 + 1 + 70 + 5 + 2, 'only 2027 leads are in the 2027 pipeline');
  assert.equal(sum(y26.sales.stages), 2 + 1 + 1, 'only 2026 leads are in the 2026 pipeline');
  assert.deepEqual(y27.marketing.reasons, {'B2C / consumer': 2});
  assert.deepEqual(y26.marketing.reasons, {'B2C / consumer': 1});
  assert.equal(y27.sales.won, 1); assert.equal(y26.sales.won, 1);
  assert.equal(y27.marketing.notCounted, 2); assert.equal(y26.marketing.notCounted, 1);
  assert.equal(y27.totalLeads, y26.totalLeads, 'the size of the whole file does not depend on the year');
});
test('a lead with no date shows up in the current year, where it needs fixing', () => {
  const g = loadGs({today: '2027-03-10', leadRows: [...many(1, {d1: '05/01/2027'}), lead({d1: '', company: 'No date Co'})]});
  assert.equal(Object.values(plain(g.leadsReport_(2027)).sales.stages).reduce((a, b) => a + b, 0), 2);
  assert.equal(Object.values(plain(g.leadsReport_(2026)).sales.stages).reduce((a, b) => a + b, 0), 0);
});
test('the monthly lead score judges the last complete month, never the one in progress', () => {
  const k = plain(loadGs({today: '2027-03-10', leadRows: mix()}).leadsReport_(2027)).kpi;
  assert.equal(k.leads.value, 5, 'value is March so far');
  assert.equal(k.leads.month, '2027-03');
  assert.deepEqual([k.leads.scoredMonth, k.leads.scoredValue, k.leads.score], ['2027-02', 70, 3], 'February: 70 leads is on target; March so far (5) must not drag it to 1');
  assert.equal(k.leads.avgMonthly, 37.5, 'the monthly average covers the two complete months: (5 + 70) / 2');
});
test('in the first month of the year nothing is scored yet', () => {
  const k = plain(loadGs({today: '2027-01-20', leadRows: many(3, {d1: '05/01/2027'})}).leadsReport_(2027)).kpi;
  assert.equal(k.leads.score, null); assert.equal(k.leads.scoredMonth, ''); assert.equal(k.leads.value, 3); assert.match(k.leads.note, /first month is complete/);
  assert.equal(k.cpl.score, null);
});
test('a finished year is scored on December', () => {
  const k = plain(loadGs({today: '2027-03-10', leadRows: [...many(90, {d1: '03/12/2026'}), ...many(3, {d1: '03/11/2026'})]}).leadsReport_(2026)).kpi;
  assert.deepEqual([k.leads.scoredMonth, k.leads.scoredValue, k.leads.score], ['2026-12', 90, 4]);
});
test('cost per lead uses a complete month too', () => {
  const props = {PERF_INPUTS: JSON.stringify({MARKETING_SPEND: {'2027-02': 21000, '2027-03': 20000}})};
  const k = plain(loadGs({today: '2027-03-10', props, leadRows: mix()}).leadsReport_(2027)).kpi;
  assert.deepEqual([k.cpl.month, k.cpl.value, k.cpl.score], ['2027-02', 300, 3], '21,000 / 70 leads in February; March (20,000 / 5 so far) is not used');
  assert.equal(k.cpl.ytd, 280, 'year to date: 21,000 over the 75 leads of the two complete months');
  const none = plain(loadGs({today: '2027-03-10', leadRows: mix()}).leadsReport_(2027)).kpi;
  assert.equal(none.cpl.value, null); assert.match(none.cpl.note, /setPerfInputs/);
});
test('scorecard inputs come from a private Script property, not from the public file', () => {
  const g = loadGs({props: {PERF_INPUTS: JSON.stringify({MARKETING_SPEND: {'2027-01': 21000, 'bad': 5, '2027-02': -3}, DOMESTIC_SALES: {prev: 1000, curr: 1500}, SKU: {total: 50, complete: 80}, SKU_COMPLETE_ON: '2027-05-01'})}});
  assert.deepEqual(plain(g.perfInputs_()), {MARKETING_SPEND: {'2027-01': 21000}, DOMESTIC_SALES: {prev: 1000, curr: 1500}, SKU: {total: 50, complete: 50}, SKU_COMPLETE_ON: '2027-05-01'});
  assert.deepEqual(plain(loadGs({props: {PERF_INPUTS: 'not json'}}).perfInputs_()), {MARKETING_SPEND: {}, DOMESTIC_SALES: {prev: 0, curr: 0}, SKU: {total: 0, complete: 0}, SKU_COMPLETE_ON: ''});
  const k = plain(loadGs({today: '2027-03-10', leadRows: mix(), props: {PERF_INPUTS: JSON.stringify({DOMESTIC_SALES: {prev: 1000, curr: 1500}, SKU: {total: 10, complete: 5}})}}).leadsReport_(2027)).kpi;
  assert.deepEqual([k.growth.value, k.growth.score, k.assets.value], [50, 3, 50], 'own-brand growth and SKU coverage are no longer N/A once entered');
  assert.equal(k.weighted.coverage, 35 + 20, 'leads (35) and growth (20) now carry weight; assets wait for the finish date');
});

/* ---------------- Page ---------------- */
test('a project past its end date is not active', async () => {
  const p = signedIn(); await p.settle();
  const hub = {...HUB, projects: {content: {status: 'In progress', due: day(-5), start: day(-60)}, 'line-oa': {status: 'In progress', due: day(30), start: day(-10)}, 'paid-ads': {status: 'Done', due: day(-30), start: day(-90)}}};
  p.run('applyHub(' + JSON.stringify(hub) + ')');
  assert.deepEqual(plain(p.run('["content", "line-oa", "paid-ads"].map(id => pjState(PROJECTS.find(x => x.id === id)))')), ['Past end date', 'In progress', 'Done']);
  p.run('renderOverview()');
  const total = p.run('PROJECTS.length');
  assert.match(p.$('#stats').innerHTML, new RegExp(`<div class="n">${total - 2}</div><div class="l">Active projects</div><div class="h">1 past their end date`));
  p.run('renderProjects()');
  const html = p.$('#projects').innerHTML;
  assert.match(html, /Past end date/);
  assert.ok(html.indexOf('Past end date') > html.indexOf('In progress'), 'projects that are still running are listed first');
  p.run('$("#pjStatus").value = "Past end date"; renderProjects()');
  assert.equal([...p.$('#projects').innerHTML.matchAll(/class="card pj"/g)].length, 1);
});
test('Shopee months carry a year, so January 2026 and January 2027 differ', async () => {
  const p = signedIn(); await p.settle();
  const saved = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'].map((m, i) => ({m, sales: 100 + i, orders: 1}));
  p.run('HUB.shopee = null');                                              // only the saved figures, no live feed yet
  p.run('applyHub(' + JSON.stringify({...HUB, asOf: '2026-09-30', perf: {shopeeMonthly: saved}}) + ')');
  assert.deepEqual(plain(p.run('PERF.shopeeMonthly.map(x => x.ym)')), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'], 'saved months are numbered back from the last one');
  assert.equal(p.run('spansYears(PERF.shopeeMonthly)'), false);
  assert.equal(p.run('monthTag(PERF.shopeeMonthly[0], PERF.shopeeMonthly)'), 'Jan', 'a single year needs no year on the label');
  const daily = ['2026-08-03', '2026-09-10', '2026-12-01', '2027-01-05'].map(Date => ({Date, 'Confirmed Sales': '500', 'Confirmed Orders': '2'}));
  p.run(`HUB.shopee = [${JSON.stringify(daily)}, [], []]; applyShopee(...HUB.shopee)`);
  const ym = plain(p.run('PERF.shopeeMonthly.map(x => x.ym)'));
  assert.equal(new Set(ym).size, ym.length, 'no two months share a year-month');
  assert.deepEqual(ym.slice(0, 7), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'], 'saved months before the live sheet starts are kept');
  assert.ok(ym.includes('2027-01') && ym.includes('2026-08'));
  assert.deepEqual(plain(p.run('[monthTag(PERF.shopeeMonthly[0], PERF.shopeeMonthly), monthTag(PERF.shopeeMonthly.at(-1), PERF.shopeeMonthly)]')), ['Jan ’26', 'Jan ’27']);
  p.run('renderPerf()'); const chart = p.$('#perf').innerHTML; assert.match(chart, /Jan ’26/); assert.match(chart, /Jan ’27/);
});
test('live lead cards: the complete month is scored and the month in progress is shown beside it', async () => {
  const feed = {year: 2026, totalLeads: 918, kpi: {notStarted: false, leads: {value: 7, month: '2026-12', ytd: 80, score: 1, scoredMonth: '2026-11', scoredValue: 55, target: '70–84 / month'}},
    sales: {stages: {New: 10, Contacted: 5, Qualified: 8, Quotation: 3, Won: 2, Lost: 4}, needsFollowUp: 6}};
  const p = signedIn({answers: {leads: reply => reply({ok: true, data: feed})}}); await p.settle();
  p.run('loadLeadsLive(true)'); await p.settle(); p.run('renderKpis()');
  const html = p.$('#kpis').innerHTML;
  assert.match(html, /Qualified leads · Nov/); assert.match(html, />55</); assert.match(html, /Target 70–84 \/ month · 7 so far in Dec/); assert.match(html, /Below target/);
  const first = {...feed, kpi: {...feed.kpi, leads: {...feed.kpi.leads, score: null, scoredMonth: '', scoredValue: null}}};
  p.run('applyLeadsLive(' + JSON.stringify(first) + '); renderKpis()');
  assert.match(p.$('#kpis').innerHTML, /Qualified leads · Dec/); assert.match(p.$('#kpis').innerHTML, /scored when the month is complete/); assert.match(p.$('#kpis').innerHTML, /In progress/);
});
