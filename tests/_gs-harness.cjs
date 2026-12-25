'use strict';
// Runs apps-script/Code.gs outside Google, against a stand-in for the Google services. Synthetic data only; no network.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const gs = fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8');

const LEAD_HEAD = ['Company name', 'Customer type', 'Industry', 'Category', 'Customer interests', 'Telephone', 'Mobile', 'E-mail', 'Contact name', '(1st)', 'Detail (1st)', '(2nd)', 'Detail (2nd)',
  '(3rd)', 'Detail (3rd)', 'Value of project', 'Type', 'Ref. by', 'Status', 'Result', 'Sale (฿)', 'Responsible person', 'Sent date'];
/** One row of the Lead tab. Defaults make a lead that counts as a qualified B2B lead. */
function lead(o) {
  const r = {company: 'Co ' + Math.random().toString(36).slice(2, 8), ctype: 'B2B', industry: 'Food', cat: 'gloves', interest: 'gloves', d1: '05/01/2027', value: '10000', type: 'New', ref: 'LINE OA', status: '', owner: 'Lit', ...o};
  return [r.company, r.ctype, r.industry, r.cat, r.interest, '', '', '', '', r.d1, '', '', '', '', '', r.value, r.type, r.ref, r.status, '', '', r.owner, ''];
}
const many = (n, o) => Array.from({length: n}, (_, i) => lead({company: `${o.d1}-${i}`, ...o}));

/** today = the date the script thinks it is (Bangkok); props = Script properties; leadRows = rows of the Lead tab. */
function loadGs({today = '2027-03-10', props = {}, leadRows = []} = {}) {
  const tabs = {Lead: [LEAD_HEAD, ...leadRows]};
  const ctx = vm.createContext({
    console: {log() {}, warn() {}},
    Utilities: {formatDate: (d, tz, f) => f === 'yyyy-MM-dd' ? today : new Date(d).toISOString()},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}, remove() {}, removeAll() {}})},
    PropertiesService: {getScriptProperties: () => ({getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }})},
    SpreadsheetApp: {openById: () => ({getSheetByName: n => tabs[n] ? {getDataRange: () => ({getDisplayValues: () => tabs[n]})} : null})}
  });
  vm.runInContext(gs + '\nthis.__api = {classifyEvent_, leadsReport_, perfInputs_, scoreLeads_, scoreCpl_};', ctx);
  return ctx.__api;
}
module.exports = {loadGs, lead, many, LEAD_HEAD, gs};
