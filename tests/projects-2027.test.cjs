'use strict';
// 2027 projects: the public page holds names only; status, dates, goals and links arrive after sign-in; planning-only projects never reach the public request form.
// Synthetic data only. The real private content file is never read by tests.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {html, plain, day, page, signedIn, HUB} = require('./_harness.cjs');

const NEW_IDS = ['m2027', 'q1-b2b', 'q1-data', 'q1-tools', 'q1-camp', 'q2-2027', 'q3-2027', 'q4-2027', 'fb-ads-2027', 'line-2027', 'shopee-2027', 'woon-2027', 'days-2027'];
const INTERNAL = ['m2027', 'q1-b2b', 'q1-data', 'q1-tools', 'q1-camp', 'q2-2027', 'q3-2027', 'q4-2027'];
const hubWith = (over = {}) => ({...HUB, projects: {...HUB.projects, ...Object.fromEntries(NEW_IDS.map(id => [id, {status: 'Planning', goal: 'SYNTH-GOAL-' + id, start: day(10), due: day(100), approver: 'Bo', briefUrl: 'https://docs.google.com/document/d/synthetic/edit'}])), ...over}, th: {...HUB.th}});

test('the page knows the 2027 projects by name only', () => {
  const p = page();
  assert.deepEqual(plain(p.run(`${JSON.stringify(NEW_IDS)}.filter(id => PROJECTS.some(x => x.id === id))`)), NEW_IDS);
  for (const id of NEW_IDS) assert.deepEqual(plain(p.run(`PROJECT_PRIVATE.filter(k => PROJECTS.find(x => x.id === "${id}")[k])`)), [], id + ' carries no status, dates, goal or link before sign-in');
  assert.equal(new Set(plain(p.run('PROJECTS.map(x => x.id)'))).size, plain(p.run('PROJECTS.length')), 'project ids are unique');
});
test('planning-only projects are never offered to people outside the department', async () => {
  const p = page(); await p.settle();
  p.run('buildForm()');
  const form = p.$('#rqForm').innerHTML;
  for (const id of INTERNAL) assert.ok(!form.includes(`value="${id}"`), id + ' must not be on the public form');
  for (const id of ['fb-ads-2027', 'line-2027', 'shopee-2027', 'woon-2027', 'days-2027']) assert.ok(form.includes(`value="${id}"`), id + ' can be chosen as a related project');
  assert.ok(form.includes('value="paid-ads"'), 'the earlier projects are still offered');
  assert.ok(!form.includes('SYNTH-GOAL'));
});
test('nothing about the 2027 plan is in the public file', () => {
  for (const bad of ['Qualified leads 40', '฿12,000', '484 records', 'Pick Up Where We Left Off', 'Woon, Unfiltered', '35 images', '1_CCcHgiTnFqrET', '12m2HClS47vXo1nDtn0weeR7SMFXzqYgG11Fj9ixX4nY', '1IlpcnI-GR4GD0zT37RbLK7qHT83hPSETX0UmKjKqDsg']) assert.ok(!html.includes(bad), bad);
});
test('after sign-in the 2027 projects show their status, dates and goals, and none is past its end date', async () => {
  const p = signedIn(); await p.settle();
  p.run('applyHub(' + JSON.stringify(hubWith()) + ')');
  assert.deepEqual(plain(p.run(`${JSON.stringify(NEW_IDS)}.map(id => pjState(PROJECTS.find(x => x.id === id)))`)), NEW_IDS.map(() => 'Planning'));
  assert.equal(p.run('PROJECTS.find(x => x.id === "line-2027").goal'), 'SYNTH-GOAL-line-2027');
  p.run('renderOverview()');
  assert.match(p.$('#stats').innerHTML, /<div class="l">Active projects<\/div>/);
  const active = +/<div class="n">(\d+)<\/div><div class="l">Active projects/.exec(p.$('#stats').innerHTML)[1];
  assert.ok(active >= NEW_IDS.length, 'the 2027 projects count as active; the 2026 ones do not');
  p.run('renderProjects()');
  const cards = p.$('#projects').innerHTML;
  for (const id of NEW_IDS) assert.ok(cards.includes(`href="#p/${id}"`), id + ' has a card');
  assert.ok(cards.indexOf('href="#p/fb-ads-2027"') < cards.indexOf('href="#p/content"'), 'running projects come before the ones past their end date');
});
test('signing out removes the 2027 details again', async () => {
  const p = signedIn(); await p.settle();
  p.run('applyHub(' + JSON.stringify(hubWith()) + ')'); p.run('resetPrivate()');
  for (const id of NEW_IDS) assert.deepEqual(plain(p.run(`PROJECT_PRIVATE.filter(k => PROJECTS.find(x => x.id === "${id}")[k])`)), [], id);
  assert.ok(!p.$('#projects').innerHTML.includes('SYNTH-GOAL'));
});
test('the new names and channels have Thai', () => {
  const p = page();
  const missing = plain(p.run(`[...new Set(PROJECTS.filter(x => ${JSON.stringify(NEW_IDS)}.includes(x.id)).flatMap(x => [x.en?.name || x.name, x.channel]))].filter(s => !Object.hasOwn(TH, s))`));
  assert.deepEqual(missing, []);
});
