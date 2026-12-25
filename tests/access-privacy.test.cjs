'use strict';
// Sign-in gate, private data and the request form's availability. Synthetic data only; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {html, gs, script, day, plain, token, TASK_HEAD, task, DESIGN_HEAD, TASKS, DESIGN, HUB, page, signedIn, SECRET} = require('./_harness.cjs');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');

test('the public file holds no figures, tasks, events or published sheet links', () => {
  assert.doesNotMatch(html, /const GENERATED|MANUAL_TASKS|BG-2026\d{4}-\d|output=csv|format=csv|\/d\/e\/2PACX/);
  assert.match(script, /const LINKS = \{\}, FEED = \[\], MILESTONES = \[\];/);
  assert.match(script, /shopeeMonthly: \[\], shopeeAds: \[\], augCash: null/);
  assert.doesNotMatch(html, /<div class="n">[\d,]+ GB/);
});
test('signed out: only the request form is drawn and project links stay shut', async () => {
  const p = page({hash: '#p/content'}); await p.settle();
  assert.equal(p.tab(), 'request'); assert.equal(p.open(), false);
  p.location.hash = '#p/content'; p.run('route()'); assert.equal(p.open(), false);
  p.run('openDay("2026-12-25")'); p.run('openTask({title:"x",project:"content",assignee:"nat",status:"todo"})'); assert.equal(p.open(), false);
  for (const s of ['#stats', '#board', '#perf', '#projects', '#cal', '#kpis', '#panel']) assert.equal(p.$(s).innerHTML, '', s);
  assert.deepEqual([...new Set(p.calls.map(c => c.action))], ['availability']);
});
test('printing shows hidden sections only while signed in', async () => {
  assert.doesNotMatch(html, /@media print\{[^\n]*[},]\.hidden\{display:block/);
  assert.match(html, /\.signed-in section\.hidden\[id\^="tab-"\]\{display:block!important\}/);
  const p = signedIn(); await p.settle(); assert.equal(p.run('document.body').classList.contains('signed-in'), true);
  p.run('signOut()'); assert.equal(p.run('document.body').classList.contains('signed-in'), false);
});
test('signing out removes live data from the page and from memory, and late answers cannot bring it back', async () => {
  let release; const p = signedIn(); await p.settle();
  p.run('showTab("projects")'); assert.match(p.text(), SECRET);
  p.state.tasks = reply => new Promise(r => { release = () => r(reply({ok: true, rows: TASKS})); });
  p.run('loadSheetTasks(true)'); await p.settle();
  p.run('signOut()'); release(); await p.settle();
  assert.doesNotMatch(p.text(), SECRET);
  assert.deepEqual(plain(p.run('[TASKS.length, EVENTS.length, PERF.shopeeMonthly.length, FEED.length, Object.keys(LINKS).length, PROJECTS.some(x => x.goal || x.due), Object.keys(TH).some(k => /SECRET/.test(k))]')), [0, 0, 0, 0, 0, false, false]);
  p.location.hash = '#p/content'; p.run('route()'); assert.equal(p.open(), false);
});
test('saved figures and live Shopee numbers merge in either order', async () => {
  const p = signedIn(); await p.settle();
  assert.deepEqual(plain(p.run('PERF.shopeeMonthly.map(x => [x.m, x.sales])')), [['Jan', 1], ['Feb', 777777]]);
  p.run('applyHub(' + JSON.stringify(HUB) + ')');
  assert.deepEqual(plain(p.run('PERF.shopeeMonthly.map(x => [x.m, x.sales])')), [['Jan', 1], ['Feb', 777777]]);
});
test('the dashboard still works when the private content is not set up on the server', async () => {
  const p = signedIn({answers: {hub: r => r({ok: false, error: 'Unknown action'}), shopee: r => r({ok: false, error: 'x'})}}); await p.settle();
  assert.equal(p.run('HUB.state'), 'missing'); assert.match(p.$('#board').innerHTML, /SECRET-A/); assert.match(p.$('#perf').innerHTML, /not set up yet/);
});

test('after sign-in: Overview first, then the tab this window had open; shared links open', async () => {
  let p = signedIn(); await p.settle(); assert.equal(p.tab(), 'overview'); assert.equal(p.location.hash, '');
  p.run('showTab("board")'); const session = p.session;
  p = page({session}); await p.settle(); assert.equal(p.tab(), 'board');
  p = signedIn({hash: '#p/content'}); await p.settle(); assert.equal(p.tab(), 'overview'); assert.equal(p.open(), true); assert.match(p.$('#panel').innerHTML, /SECRET-GOAL/);
  p = signedIn({hash: '#request'}); await p.settle(); assert.equal(p.tab(), 'request');
  p = signedIn(); await p.settle(); p.run('showTab("board"); signOut()'); assert.equal('bg-tab' in p.session, false);
});
test('an expired sign-in returns to the same tab after signing in again', async () => {
  const p = signedIn(); await p.settle(); p.run('showTab("calendar"); authLost("AUTH")'); assert.equal(p.tab(), 'request');
  p.run('onCredential({credential:"' + token('u1', 'new') + '"})'); await p.settle(); assert.equal(p.tab(), 'calendar');
});

test('a failed access check is tried again before anything closes', async () => {
  let n = 0; const p = signedIn({answers: {whoami: r => { if (++n < 3) throw new TypeError('network'); return r({ok: true, configured: true, allowed: true, email: 'a@example.com'}); }}});
  await p.settle(); assert.equal(n, 3); assert.equal(p.tab(), 'overview');
});
test('when every try fails: a signed-in person keeps working, a new visitor can press Try again', async () => {
  const p = signedIn(); await p.settle(); p.run('showTab("board")'); p.state.whoami = () => { throw new TypeError('network'); };
  p.run('onCredential({credential:"' + token('u1', 'renewed') + '"})'); await p.settle();
  assert.equal(p.tab(), 'board'); assert.match(p.$('#board').innerHTML, /SECRET-A/); assert.ok(p.timers.some(t => t[1] === 60000));
  const q = signedIn({answers: {whoami: r => r({ok: false, error: 'Could not check the sign-in with Google'})}}); await q.settle();
  assert.equal(q.tab(), 'request'); assert.match(q.$('#authBox').innerHTML, /retryAccess/); assert.doesNotMatch(q.text(), SECRET);
  q.state.whoami = null; q.run('verifyAccess()'); await q.settle(); assert.equal(q.tab(), 'overview');
});
test('a clear "no" and a different account close the dashboard at once', async () => {
  const p = signedIn(); await p.settle(); p.state.allowed = false;
  p.run('onCredential({credential:"' + token('u1', 'renewed') + '"})'); await p.settle(); assert.equal(p.tab(), 'request'); assert.doesNotMatch(p.text(), SECRET);
  const q = signedIn(); await q.settle(); q.state.whoami = () => new Promise(() => {});
  q.run('onCredential({credential:"' + token('someone-else') + '"})'); assert.equal(q.tab(), 'request'); assert.doesNotMatch(q.text(), SECRET);
});
test('renewing the same sign-in keeps an unfinished AI Workspace prompt', async () => {
  const p = signedIn(); await p.settle(); p.$('#webAiPrompt').value = 'my draft';
  p.run('onCredential({credential:"' + token('u1', 'renewed') + '"})'); await p.settle(); assert.equal(p.$('#webAiPrompt').value, 'my draft');
  p.run('onCredential({credential:"' + token('u2') + '"})'); assert.equal(p.$('#webAiPrompt').value, '');
});

test('a status changed from a project panel is saved with the e-mail choice, and the choice is remembered', async () => {
  for (const tick of [true, false]) {
    const p = signedIn({hash: '#p/content', local: {'dashboard-pass': 'x', 'dashboard-notify': '0'}}); await p.settle();
    p.run('openTask(TASKS.find(t => t.title === "SECRET-A"))'); assert.match(p.$('#panel').innerHTML, /id="notifyBox" checked/);
    p.$('#notifyBox').checked = tick; await p.run('setTaskStatus("done")');
    assert.equal(p.calls.find(c => c.action === 'setStatus').body.notify, tick); assert.equal(p.local['dashboard-notify-2'], tick ? '1' : '0');
    assert.match(p.$('#panel').innerHTML, /SECRET-A/); assert.match(p.$('#stmsg').textContent, /Saved/);
  }
});
test('live updates never redraw an open task panel; an open project panel is refreshed', async () => {
  const p = signedIn({hash: '#p/content'}); await p.settle();
  p.state.tasks = r => r({ok: true, rows: [...TASKS, task('SECRET-NEW', 'Bo', 'To do', day(1))]});
  await p.run('loadSheetTasks(false)'); assert.match(p.$('#panel').innerHTML, /SECRET-NEW/);
  p.run('openTask(TASKS.find(t => t.title === "SECRET-A"))'); p.$('#panel').innerHTML = 'someone is typing here';
  p.state.tasks = r => r({ok: true, rows: TASKS}); await p.run('loadSheetTasks(false)');
  assert.equal(p.$('#panel').innerHTML, 'someone is typing here'); assert.equal(p.open(), true);
});

test('the public request form uses live counts, and claims nothing when they are unavailable', async () => {
  const p = page(); await p.settle();
  assert.deepEqual(plain(p.run('availability().map(a => [a.p.id, a.free, a.level])')), [['nat', 10, 'open'], ['prateap', 0, 'full'], ['creator', 12, 'open']]);
  const q = page({answers: {availability: r => r({ok: false, error: 'Unknown action'})}}); await q.settle();
  assert.deepEqual(plain(q.run('availability().map(a => [a.p.id, a.free, a.level])')), [['nat', null, 'unknown'], ['prateap', null, 'unknown'], ['creator', null, 'unknown']]);
});

/* ---------- Apps Script ---------- */
function server(props = {}, google = () => ({code: 200, body: {}})) {
  const cache = new Map();
  const c = vm.createContext({
    Utilities: {formatDate: (d, tz, f) => { assert.equal(f, 'yyyy-MM-dd'); return new Date(+d + 7 * 36e5).toISOString().slice(0, 10); }, computeDigest: (a, t) => [...Buffer.from(t)].slice(-20), DigestAlgorithm: {}, Charset: {}},
    CacheService: {getScriptCache: () => ({get: k => cache.get(k) || null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k)})},
    PropertiesService: {getScriptProperties: () => ({getProperty: k => props[k] || null})},
    ContentService: {createTextOutput: t => ({setMimeType: () => JSON.parse(t)}), MimeType: {}},
    UrlFetchApp: {fetch: () => { const r = google(); return {getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body)}; }},
    DriveApp: {getFileById: id => { assert.equal(id, 'A'.repeat(33)); return {getBlob: () => ({getDataAsString: () => JSON.stringify(HUB)})}; }}
  });
  vm.runInContext(gs + '\n;taskRows_ = function () { return ' + JSON.stringify(TASKS) + '; }; designerFeed_ = function () { return ' + JSON.stringify(DESIGN) + '; };', c);
  return {get: (action, idToken) => c.doGet({parameter: {action, idToken}})};
}
const GATE = {GOOGLE_CLIENT_ID: 'cid', ACCESS_EMAILS: 'a@example.com'};
const person = email => () => ({code: 200, body: {aud: 'cid', iss: 'accounts.google.com', email_verified: 'true', email, exp: Math.floor(Date.now() / 1000) + 3600}});
test('server availability: counts only, and the same numbers the signed-in dashboard shows', async () => {
  const r = server(GATE).get('availability');
  assert.deepEqual(r, {ok: true, people: {nat: {open: 3, next: day(2)}, prateap: {open: 3, next: day(3)}, creator: {open: 1, next: day(5)}}});
  const p = signedIn(); await p.settle();
  assert.deepEqual(plain(p.run('Object.fromEntries(availability().map(a => [a.p.id, a.open]))')), {nat: 3, prateap: 3, creator: 1});
});
test('server private content: marketing list only, and never while access control is off', () => {
  const props = {...GATE, HUB_FILE: 'https://drive.google.com/file/d/' + 'A'.repeat(33) + '/view?usp=drive_link'};
  assert.equal(server(props).get('hub').code, 'AUTH');
  assert.equal(server(props, person('b@example.com')).get('hub', 't').code, 'FORBIDDEN');
  assert.equal(server(props, person('a@example.com')).get('hub', 't').hub.projects.content.goal, 'SECRET-GOAL');
  assert.equal(server({HUB_FILE: props.HUB_FILE}).get('hub').code, 'NOGATE');
  assert.equal(server(GATE, person('a@example.com')).get('hub', 't').code, 'NOHUB');
});
test('server: a Google hiccup is reported as an error, not as "not on the list", and still gives no data', () => {
  for (const g of [() => ({code: 503, body: {}}), () => { throw new Error('timeout'); }]) {
    const s = server(GATE, g);
    assert.equal(s.get('whoami', 't').ok, false); assert.equal('allowed' in s.get('whoami', 't'), false);
    const r = s.get('tasks', 't'); assert.equal(r.ok, false); assert.equal(r.code, undefined); assert.equal(r.rows, undefined);
  }
  assert.equal(server(GATE, () => ({code: 400, body: {}})).get('whoami', 't').allowed, false);
});
