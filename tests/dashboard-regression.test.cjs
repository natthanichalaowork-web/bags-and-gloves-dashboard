'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const root = path.join(__dirname, '..');
const backend = fs.readFileSync(path.join(root, 'apps-script/Code.gs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function service(overrides = {}) {
  const env = vm.createContext({ console, Date, ...overrides });
  vm.runInContext(backend, env);
  return env;
}

test('calendar includes eligible public/default work events, not private/confidential titles or unclassified events', () => {
  const cached = new Map([['cal', JSON.stringify([{title: 'old unfiltered result'}])]]);
  const V = { DEFAULT:'DEFAULT', PUBLIC:'PUBLIC', PRIVATE:'PRIVATE', CONFIDENTIAL:'CONFIDENTIAL' };
  const ev = (title, visibility) => ({
    getVisibility: () => visibility,
    getTitle: () => title,
    isAllDayEvent: () => false,
    getStartTime: () => new Date('2026-12-25T09:00:00Z'),
    getGuestList: () => []
  });
  const calendar = {getEvents: () => [
    ev('Internal Newsletter 1/3: Info deadline', V.DEFAULT),
    ev('POST product update', V.PUBLIC),
    ev('Marketing: private appointment', V.PRIVATE),
    ev('Shopee confidential appointment', V.CONFIDENTIAL),
    ev('Not a work event', V.DEFAULT),
    ev('Marketing: undefined visibility', undefined)
  ]};
  const ctx = service({
    CacheService: {getScriptCache: () => ({get: k => cached.get(k), put: (k,v) => cached.set(k,v)})},
    CalendarApp: {Visibility: V, getCalendarById: () => calendar, getDefaultCalendar: () => {throw new Error('Unexpected fallback');}},
    Utilities: {formatDate: (d,_,fmt) => fmt === 'HH:mm' ? '16:00' : '2026-12-25'}
  });
  const result = JSON.parse(JSON.stringify(ctx.calendarRows_()));
  assert.deepEqual(result.map(r => r.title), ['Internal Newsletter 1/3: Info deadline','POST product update']);
  assert.equal(result[0].cat, 'team');
  assert.equal(result[0].t, '16:00');
  assert.deepEqual(Object.keys(result[0]).sort(), ['cat','d','t','title','who']);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calendarRows_())), result);
});

test('configured marketing calendar unavailable: fail closed, never read another calendar', () => {
  const ctx = service({
    CacheService: {getScriptCache: () => ({get: () => null})},
    CalendarApp: {getCalendarById: () => null, getDefaultCalendar: () => {throw new Error('Unexpected fallback');}}
  });
  assert.throws(() => ctx.calendarRows_(), /Configured marketing calendar is unavailable/);
});

test('scan age rejects malformed/future date and tolerates small clock skew', () => {
  const ctx = service();
  assert.equal(ctx.driveScanAgeDays_(new Date(Date.now() - 8*86400000 - 1000).toISOString()), 8);
  assert.equal(ctx.driveScanAgeDays_(new Date(Date.now() + 60*1000).toISOString()), 0);
  assert.throws(() => ctx.driveScanAgeDays_('invalid'), /invalid scan timestamp/);
  assert.throws(() => ctx.driveScanAgeDays_(new Date(Date.now() + 24*3600000).toISOString()), /invalid scan timestamp/);
});

test('scan upload rejects corrupt date before writing, preserves old index; trashed index is unavailable', () => {
  let trashed = true, created = 0, writes = 0;
  const props = { getProperty: k => k === 'DRIVE_INDEX_FILE_ID' ? 'fake-index' : k === 'DRIVE_SYNC_KEY' ? 'test-key' : null, setProperties: () => ++writes };
  const ctx = service({
    PropertiesService: {getScriptProperties: () => props},
    DriveApp: {getFileById: () => ({isTrashed: () => trashed}), createFile: () => ++created}
  });
  assert.equal(ctx.driveIndexFile_(), null);
  trashed = false;
  assert.ok(ctx.driveIndexFile_());
  const result = ctx.driveSync_(JSON.stringify({key:'test-key',summary:{scannedAt:'invalid',diskTotal:100,files:2}, index:'QUJDREVGR0hJSktMTU5PUA=='}));
  assert.equal(result.ok, false);
  assert.match(result.error, /invalid scan timestamp/);
  assert.equal(created, 0);
  assert.equal(writes, 0);
});

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return {promise, resolve};
}
function front() {
  // Execute the same functions loaded by the dashboard, with only rendering and network seams mocked.
  const dv = html.slice(html.indexOf('const DV = '), html.indexOf('const dvWin = '));
  const authStart = html.indexOf('const AUTH = ');
  const authEnd = html.indexOf('function initAuth()', authStart);
  const auth = html.slice(authStart, authEnd);
  const requests = [], rendered = [], elements = new Map();
  const ctx = vm.createContext({
    console, Date, Response, Blob, DecompressionStream, Uint8Array, atob,
    SETTINGS:{googleClientId:'mock',apiUrl:'https://example.invalid/exec'},
    document:{querySelectorAll: () => [], querySelector: () => null},
    window:{}, sessionStorage:{removeItem() {},setItem() {}},
    $: k => { if (!elements.has(k)) elements.set(k,{innerHTML:'',textContent:'',value:'',classList:{contains:()=>true}}); return elements.get(k); },
    T: t=>t, esc:t=>t, LANG:'en',
    fetch: url => { const p = deferred(); requests.push({url,p}); return p.promise; },
    loadSheetTasks: async()=>{}, schedulePoll:()=>{}, loadShopee:()=>{}, loadCalendar:()=>{}, scActive:()=>false,
    renderDriveIndex:()=>rendered.push('index')
  });
  vm.runInContext(auth + '\n' + dv + '\nrenderDriveCards=()=>{}; renderAuth=()=>{}; applyAccess=()=>{if (!canSee()) dvClear()};', ctx);
  const call = src => vm.runInContext(src,ctx);
  const signin = token => call('AUTH.token = '+JSON.stringify(token)+'; AUTH.verifiedToken = AUTH.token; AUTH.allowed = true;');
  const answer = (entry,obj) => entry.p.resolve({json: async()=>obj});
  const index = {ok:true,data:zlib.gzipSync(JSON.stringify({f:[['',-1]],root:'fake',c:{}})).toString('base64')};
  return {ctx,call,signin,requests,rendered,answer,index};
}

test('old drive response after sign-out cannot repopulate cached file list or disrupt a new session', async () => {
  const f = front();
  f.signin('old');
  const old = f.call('loadDriveIndex()');
  assert.equal(f.requests.length,1);
  f.call('signOut()');
  assert.equal(f.call('DV.loading'),null);
  f.signin('new');
  const recent = f.call('loadDriveIndex()');
  assert.equal(f.requests.length,2);
  f.answer(f.requests[0],f.index);
  await old;
  assert.equal(f.call('DV.idx'),null);
  assert.ok(f.call('DV.loading'));
  f.answer(f.requests[1],f.index);
  await recent;
  assert.equal(f.call('DV.idx.root'),'fake');
  assert.deepEqual(f.rendered,['index']);
});

test('old summary response after sign-out is ignored', async () => {
  const f = front();
  f.signin('old');
  const old = f.call('loadDriveSummary()');
  f.call('signOut()');
  f.answer(f.requests[0],{ok:true,summary:{scannedAt:'old'}});
  await old;
  assert.equal(f.call('DV.summary'),null);
});

test('late whoami response does not restore signed-out access', async () => {
  const f = front();
  f.call('AUTH.token="old";');
  const verify = f.call('verifyAccess()');
  f.call('signOut()');
  f.answer(f.requests[0],{ok:true,allowed:true,email:'fake@example.invalid'});
  await verify;
  assert.equal(f.call('AUTH.allowed'),false);
  assert.equal(f.call('AUTH.token'),'');
});

test('unverified credential cannot load the Design drive', async () => {
  const f = front();
  f.signin('old');
  f.call('AUTH.token="not-verified";');
  await f.call('loadDriveIndex()');
  await f.call('loadDriveSummary()');
  assert.equal(f.requests.length,0);
});
