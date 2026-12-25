'use strict';
// Sign-in gate, private data and the request form's availability. Synthetic data only; no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const gs = fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8');
const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));

const day = n => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);   // Bangkok date
const plain = v => JSON.parse(JSON.stringify(v));
const token = (sub, extra = '') => 'h.' + Buffer.from(JSON.stringify({sub, exp: Math.floor(Date.now() / 1000) + 3600, extra})).toString('base64url') + '.s';
const TASK_HEAD = ['Project', 'Task', 'Assignee', 'Status', 'Due date', 'Priority', 'Notes', 'Type', 'Requested by', 'Hours', 'Affects', 'Request ID', 'Designer ID', 'Publish date', 'Status note'];
const task = (name, who, status, due, did = '', notes = '') => ['content', name, who, status, due, 'Medium', notes, '', '', '', '', '', did, '', ''];
const DESIGN_HEAD = ['Task_ID', 'Publish_Date', 'Design_Due', 'Campaign', 'Content', 'Designer', 'Status', 'Priority'];
const TASKS = [TASK_HEAD,
  task('SECRET-A', 'Natthanicha', 'To do', day(2)), task('overdue', 'nat', 'Blocked', day(-9)), task('no date', 'Natthanicha', 'In progress', ''),
  task('far away', 'Natthanicha', 'To do', day(40)), task('finished', 'Natthanicha', 'Done', day(1)), task('dropped', 'Natthanicha', 'To do', day(1), '', 'CANCELLED · x'),
  task('alias', 'Arkom', 'Review', day(5)), task('linked, designer done', 'Prateap', 'To do', day(1), 'D1'), task('linked, designer open', 'Prateap', 'Done', day(3), 'D2'),
  task('linked, designer cancelled', 'Prateap', 'To do', day(1), 'D3'), task('last day of the window', 'Prateap', 'To do', day(14)), task('one day later', 'Prateap', 'To do', day(15))];
const DESIGN = [DESIGN_HEAD,
  ['D1', day(5), day(1), 'Corp', 'one', 'Prateap', 'Approved', 'High'], ['D2', day(5), day(3), 'Corp', 'two', 'Prateap', 'In Design', 'High'],
  ['D3', day(5), day(3), 'Corp', 'three', 'Prateap', 'Cancelled', 'High'], ['D4', day(6), day(4), 'Corp', 'only in the designer sheet', 'Prateap', 'Briefed', 'High'],
  ['D5', '2026-01-01', day(4), 'Corp', 'published before the start date', 'Prateap', 'Briefed', 'High']];
const HUB = {asOf: '2026-09-30', links: {designer: 'https://example.com/d'}, projects: {content: {status: 'In progress', goal: 'SECRET-GOAL', start: '2026-09-01', due: '2026-10-01'}},
  feed: [{d: '2026-09-30', title: 'SECRET-FEED', who: 'x', url: 'https://example.com/f'}], milestones: [], perf: {shopeeMonthly: [{m: 'Jan', sales: 1, orders: 1}, {m: 'Feb', sales: 2, orders: 2}]}, th: {'SECRET-GOAL': 'ลับ'}};

/** Runs the whole page script against a very small stand-in for the browser. */
function page({hash = '', session = {}, local = {}, answers = {}} = {}) {
  const els = new Map(), calls = [], timers = [], state = {allowed: true, email: 'a@example.com', ...answers};
  const make = sel => {
    const classes = new Set(sel === '#overlay' || !/^#tab-(?!overview)/.test(sel) ? [] : ['hidden']);
    const el = {sel, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false, checked: false, dataset: {}, style: {}, options: [], children: [], scrollTop: 0, isConnected: true,
      classList: {contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on = !classes.has(c)) => { on ? classes.add(c) : classes.delete(c); return on; }},
      addEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, insertAdjacentHTML() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, select() {}, remove() {}, contains: () => false, scrollIntoView() {}};
    return el;
  };
  const $ = sel => { if (!/^#[\w-]+$|^\.source-line$|^\[data-tab="webai"\]$/.test(sel)) return null; if (['#stNote', '#stDue', '#signOutBtn', '#retryAccess', '#scYear'].includes(sel)) return els.get(sel) || (sel === '#signOutBtn' || sel === '#retryAccess' ? make(sel) : null); if (!els.has(sel)) els.set(sel, make(sel)); return els.get(sel); };
  const location = {hash, pathname: '/', search: ''};
  const store = o => ({getItem: k => k in o ? o[k] : null, setItem: (k, v) => { o[k] = String(v); }, removeItem: k => { delete o[k]; }});
  const reply = body => ({ok: true, status: 200, json: async () => plain(body)});
  const context = vm.createContext({
    document: {querySelector: $, querySelectorAll: () => [], addEventListener() {}, documentElement: make('html'), body: make('body'), head: {appendChild() {}}, createElement: make, hidden: false, activeElement: null, title: ''},
    window: {addEventListener() {}, scrollTo() {}}, location, history: {replaceState: (a, b, u) => { location.hash = u.includes('#') ? u.slice(u.indexOf('#')) : ''; }},
    navigator: {language: 'en', onLine: true, clipboard: {writeText: async () => {}}}, sessionStorage: store(session), localStorage: store(local),
    setTimeout: (f, ms) => { if (ms <= 5000) return setTimeout(f, 0); timers.push([f, ms]); return 0; }, clearTimeout: () => {}, setInterval: () => 0, matchMedia: () => ({matches: false}),
    crypto: {randomUUID: () => 'id'}, AbortController, Intl, atob, Blob, Response, console: {warn() {}, log() {}},
    fetch: async (url, opt) => {
      const u = new URL(url), action = opt && opt.method === 'POST' ? JSON.parse(opt.body).action || 'submit' : u.searchParams.get('action');
      calls.push({action, body: opt && opt.body ? JSON.parse(opt.body) : null, token: u.searchParams.get('idToken')});
      const a = state[action]; if (typeof a === 'function') return a(reply);
      if (action === 'whoami') return reply({ok: true, configured: true, allowed: state.allowed, email: state.allowed ? state.email : ''});
      if (action === 'availability') return reply({ok: true, people: {nat: {open: 2, next: ''}, prateap: {open: 12, next: day(3)}, creator: {open: 0, next: ''}}});
      if (action === 'setStatus') return reply({ok: true, saved: ['Tasks sheet, row 2'], emailed: true, emailTo: ['b@example.com']});
      if (action === 'tasks') return reply({ok: true, rows: TASKS});
      if (action === 'designer') return reply({ok: true, rows: DESIGN});
      if (action === 'calendar') return reply({ok: true, events: [{d: day(0), t: '', title: 'SECRET-EVENT', cat: 'ads'}]});
      if (action === 'hub') return reply({ok: true, hub: HUB});
      if (action === 'shopee') return reply({ok: true, data: {daily: [['Date', 'Confirmed Sales', 'Confirmed Orders'], ['2026-02-01', '777777', '5']], ads: [], cash: []}});
      return reply({ok: false, error: 'not mocked'});
    }
  });
  vm.runInContext(script, context);
  const run = s => vm.runInContext(s, context);
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1)); };
  const text = () => [...els.values()].map(e => e.innerHTML + e.textContent).join('\n');
  const tab = () => ['overview', 'scorecard', 'projects', 'board', 'calendar', 'request', 'adhoc', 'performance', 'drive', 'webai'].filter(t => !$('#tab-' + t).classList.contains('hidden')).join();
  return {run, settle, text, tab, calls, timers, state, els, $, location, session, local, open: () => $('#overlay').classList.contains('open')};
}
const signedIn = (o = {}) => page({...o, session: {'bg-idt': token('u1'), ...o.session}});
const SECRET = /SECRET-|777,777|Phase 2 — Meta.*Owner/;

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
