'use strict';
// Shared stand-in for the browser, used by the dashboard tests. Synthetic data only; no network.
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


module.exports = {html, gs, script, day, plain, token, TASK_HEAD, task, DESIGN_HEAD, TASKS, DESIGN, HUB, page, signedIn, SECRET};
