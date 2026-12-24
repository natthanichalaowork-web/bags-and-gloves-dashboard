/**
 * Bags and Gloves — Marketing Request Desk backend (Google Apps Script web app).
 *
 * What it does
 *   GET  ?action=tasks  -> live task rows from the Tasks sheet (the dashboard polls this every ~15 s)
 *   POST (JSON)         -> a request from the dashboard form:
 *                          1. logs the full request in the "Requests" tab (private)
 *                          2. adds a task row to the Tasks tab (shows on the dashboard straight away)
 *                          3. emails the assignee, CC marketing manager + marketing@bagglove.com, BCC the whole team
 *                          4. adds an all-day event on the deadline to the assignee's Google Calendar
 *
 * Setup: see SETUP.md in this folder.
 */
const CONFIG = {
  TASKS_SHEET_ID: '11Xh4zGImypXjkDXm8GUeibSFFwUdgyKNTYzCBQnMeg8',
  TASKS_TAB: 'Tasks',            // falls back to the first tab if this name is not found
  REQUESTS_TAB: 'Requests',      // created by setup()
  TIMEZONE: 'Asia/Bangkok',
  PROJECT_NAME: 'Ad-hoc requests',

  // Always CC'd on every request email.
  MANAGER_EMAIL: 'sadanan@bagglove.com',
  ALWAYS_CC: ['marketing@bagglove.com'],
  BCC_WHOLE_TEAM: true,          // also BCC everyone listed in PEOPLE below (the assignee is the To, so is never repeated)

  // Also send the requester a short confirmation copy (separate email). Set false to turn off.
  CONFIRM_TO_REQUESTER: true,

  // Add an all-day event on the deadline to the assignee's Google Calendar (as an invited guest, no extra email).
  ADD_TO_CALENDAR: true,
  DASHBOARD_URL: 'https://natthanichalaowork-web.github.io/bags-and-gloves-dashboard/',

  // ids must match the TEAM ids in index.html
  PEOPLE: {
    nat:     { name: 'Natthanicha',     email: 'natthanicha@bagglove.com' },
    prateap: { name: 'Prateap',         email: 'prateap@bagglove.com' },
    creator: { name: 'Content Creator', email: 'marketing@bagglove.com' }   // open role: use the shared inbox until someone is hired
  },

  RATE_LIMIT_PER_HOUR: 10,       // per requester email

  // Designer Automation sheet: Tasks rows that have a "Designer ID" take their Status from it (see syncFromDesigner).
  DESIGNER_SHEET_ID: '1VZjyodbbljTgY38JZPLnzcvxsmlD-sE0BCpBxEbDaCw',
  DESIGNER_TAB: 'Communication Calendar',
  DESIGNER_TABS: ['Communication Calendar', '2027'],   // every tab of the designer sheet that holds tasks (same columns); add '2028' etc. here when you create it
  DESIGNER_SYNC_MINUTES: 15,

  // Email when a task changes status (from the dashboard or by typing in the Tasks sheet).
  // To = the assignee, CC = the manager + ALWAYS_CC. "Waiting approval" goes To the manager instead (they are the approver), CC the assignee.
  // Routine moves (To do / In progress / Review) are not emailed; edit this list to change that.
  NOTIFY_ON_STATUS: true,
  NOTIFY_STATUSES: ['Needs rework', 'Waiting approval', 'Ready', 'Done', 'Blocked', 'Waiting for info', 'On hold', 'Postponed', 'Cancelled'],

  // Live calendar feed for the dashboard (?action=calendar). Only events whose title matches a rule in CAL_RULES are
  // exposed (title, date, time, category, guest first names). Private events, descriptions, locations and guest emails never leave the calendar.
  CALENDAR_ID: 'natthanicha@bagglove.com',
  CALENDAR_OWNER_NAME: 'Natthanicha',
  CALENDAR_FROM: '2026-09-01',
  CALENDAR_DAYS_AHEAD: 150,
  DESIGNER_FROM: '2026-09-20',   // only designer rows published on/after this date are added
  DESIGNER_NOTE: 'Designer sheet ·',   // Notes prefix that marks a row created (and fully managed) by the sync
  // Designer campaign -> dashboard project name (same rules as the dashboard)
  PROJECT_NAMES: {
    anniversary: '30th Anniversary', newsletter: 'Internal newsletter — Issue 07', 'ceo-lens': "Woon's Lens — CEO branding",
    'house-brand': 'House Brand launch — Built From Real Work', d1010: '10.10 campaign', 'paid-ads': 'Paid Ads Phase 2 — Meta (Ads 13–18)',
    'line-oa': 'LINE OA broadcasts — Sep / Oct', content: 'Corporate & B2C content calendar'
  }
};

const SCRIPT_VERSION = '2026-12-24b';   // shown by ?action=health so you can tell which version is deployed
const SYNC_BUDGET_MS = 240000;          // a sync run stops after 4 minutes; the next run carries on
const BACKUP_KEEP = 7;                  // daily "Backup yyyy-MM-dd" copies of the Tasks tab that are kept
const LOG_KEEP = 300;                   // rows kept in the Sync log / Audit log tabs

// Columns the dashboard is allowed to read (header prefixes, lower case). Nothing else leaves the sheet.
const PUBLIC_COLS = ['project', 'task', 'assignee', 'status', 'due', 'priority', 'notes',
                     'type', 'requested', 'hours', 'affects', 'request id', 'designer id', 'publish', 'status note'];
// Columns this script needs on the Tasks tab (added by setup() if missing).
// title pattern -> dashboard category (first match wins). Same categories as the dashboard calendar filters.
const CAL_RULES = [
  ['prep',     /^\[?PREP\]?(\s|—|-|\[|$)/i],
  ['deadline', /^\[(Designer Deadline|DESIGN DUE)\]/i],
  ['ads',      /^\[ADS\]|^Meta\b|^\[REVIEW\]\s*Optimi[sz]e Ad/i],
  ['review',   /^\[(REVIEW|Management)/i],
  ['house',    /^\[(HOUSE|LAUNCH)\]/i],
  ['line',     /^\[LINE|^LINE\b|\bLine Broadcast\b/i],
  ['ceo',      /^\[(PROOF|TEASER|CEO|WOON|RECAP)(\]|\s)|^Certificate/i],
  ['ecom',     /^\[(Tentative\s+)?(9\.9|10\.10|11\.11|12\.12|SEP|OCT|NOV|DEC|ECOM|Payday)[^\]]*\]|Makro|Shopee|Lazada/i],
  ['content',  /^POST\b|^\[(CORP|B2C|HYBRID LITE|CREATOR)\]|^Bags\b/i],
  ['team',     /^Marketing|^Internal|^\[EVENT\]|^ย้อนหลัง|^CEO|^30th|ทำบุญ|^Team\b|meeting|FoodX|FoodEx|อบรม|ครบรอบ|งานกีฬาสี|^Schedule\b/i]
];
function classifyEvent_(title) {
  const t = String(title || '').trim();
  for (let i = 0; i < CAL_RULES.length; i++) if (CAL_RULES[i][1].test(t)) return CAL_RULES[i][0];
  return '';
}

const EXTRA_TASK_COLS = ['Type', 'Requested by', 'Hours', 'Affects', 'Request ID', 'Designer ID', 'Publish date', 'Status note'];
const REQUEST_COLS = ['Request ID', 'Client ID', 'Submitted', 'Requester', 'Email', 'Department', 'Contact',
  'Request type', 'Title', 'Description', 'Details', 'Links', 'Deadline', 'Urgency', 'Urgent reason',
  'Priority', 'Assignee', 'Est. hours', 'Related project', 'Email status', 'Calendar', 'Status', 'Status updated'];

/* ---------------- web app entry points ---------------- */

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'tasks';
  try {
    if (action === 'ping') return json_({ ok: true, time: new Date().toISOString() });
    if (action === 'whoami') return json_(whoami_(e));
    if (action === 'aiConfig') return json_(aiConfig_(e && e.parameter && e.parameter.idToken));
    const gate = accessCheck_(e, action);                                     // everything below needs a Google sign-in on the marketing list (once setAccess() has been run)
    if (!gate.ok) return json_({ ok: false, code: gate.code, error: gate.error });
    if (action === 'calendar') return json_({ ok: true, events: calendarRows_(), serverTime: new Date().toISOString() });
    if (action === 'designer') return json_({ ok: true, rows: designerFeed_(), serverTime: new Date().toISOString() });
    if (action === 'health') return json_(healthReport_(false));
    if (action === 'leads' || action === 'fbleads' || action === 'ecom' || action === 'shopee') return json_({ ok: true, data: perfAction_(action, e.parameter || {}), serverTime: new Date().toISOString() });
    if (action === 'tasks') return json_({ ok: true, rows: taskRows_(), serverTime: new Date().toISOString() });
    if (action === 'drive') return json_({ ok: true, summary: driveSummary_(), serverTime: new Date().toISOString() });
    if (action === 'driveindex') return json_(driveIndex_());
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  const raw = (e && e.postData && e.postData.contents) || '';
  let body, lock;
  try {
    const isDrive = raw.indexOf('{"action":"driveSync"') === 0;
    if (!isDrive) {
      if (raw.length > 60000) return json_({ ok: false, error: 'Request too large' });
      body = JSON.parse(raw);
      // Long provider calls must not take the task/request writer lock.
      if (body && body.action === 'aiChat') return json_(aiChat_(body));
    }
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    if (isDrive) return json_(driveSync_(raw));
    if (body && body.action === 'setStatus') return json_(setStatus_(body));
    return json_(submit_(body));
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { if (lock) lock.releaseLock(); } catch (_) {}
  }
}

/* ---------------- reading tasks ---------------- */

function taskRows_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('rows');
  if (hit) return JSON.parse(hit);
  const sh = tasksSheet_();
  const values = sh.getDataRange().getValues();
  if (!values.length) return [];
  const header = values[0].map(function (h) { return String(h).trim(); });
  const keep = [];
  header.forEach(function (h, i) {
    const l = h.toLowerCase();
    if (PUBLIC_COLS.some(function (p) { return l.indexOf(p) === 0; })) keep.push(i);
  });
  const rows = values.map(function (r) {
    return keep.map(function (i) { return cell_(r[i]); });
  });
  try { cache.put('rows', JSON.stringify(rows), 10); } catch (_) {}   // 10 s cache protects the quota
  return rows;
}



/* ---------------- email when a status changes ---------------- */

function personByName_(name) {
  const k = String(name || '').trim().toLowerCase();
  if (!k) return null;
  const ids = Object.keys(CONFIG.PEOPLE);
  for (let i = 0; i < ids.length; i++) {
    const p = CONFIG.PEOPLE[ids[i]];
    if (ids[i].toLowerCase() === k || String(p.name).toLowerCase() === k) return p;
  }
  return null;
}

/**
 * Emails the people who need to know that a task changed status. Never throws: a mail problem must not undo the status change.
 * c = { title, project, assignee, from, to, note, newDue, source }
 * Returns { sent, to: [..], skipped?, error? }.
 */
function notifyStatus_(c) {
  try {
    if (!CONFIG.NOTIFY_ON_STATUS) return { sent: false, skipped: 'notifications are off' };
    if (CONFIG.NOTIFY_STATUSES.indexOf(c.to) < 0) return { sent: false, skipped: 'routine move, not emailed' };
    if (c.from && String(c.from).trim().toLowerCase() === String(c.to).toLowerCase()) return { sent: false, skipped: 'no change' };
    const cache = CacheService.getScriptCache();
    const dedupe = 'nt:' + String(c.title).slice(0, 60) + '|' + c.to;
    if (cache.get(dedupe)) return { sent: false, skipped: 'already emailed a moment ago' };
    if (MailApp.getRemainingDailyQuota() < 1) return { sent: false, error: 'daily email quota reached' };

    const person = personByName_(c.assignee);
    const manager = CONFIG.MANAGER_EMAIL;
    const real = function (e) { return e && !/^REPLACE_/i.test(e); };
    let to, cc = [];
    if (c.to === 'Waiting approval') { to = manager; if (person) cc.push(person.email); }
    else { to = person ? person.email : manager; cc.push(manager); }
    cc = cc.concat(CONFIG.ALWAYS_CC).filter(function (e, i, a) { return real(e) && e.toLowerCase() !== String(to).toLowerCase() && a.indexOf(e) === i; });
    if (!real(to)) return { sent: false, error: 'no email address configured for ' + (c.assignee || 'the assignee') };

    const rows = [['Task', c.title], ['Project', c.project || '—'], ['Assigned to', c.assignee || '—'], ['Status', (c.from ? c.from + '  →  ' : '') + c.to]];
    if (c.note) rows.push(['Reason / note', c.note]);
    if (c.newDue) rows.push(['New due date', c.newDue]);
    rows.push(['Changed from', c.source || 'dashboard']);
    const meaning = STATUS_MEANING[c.to] || '';
    const subject = '[Marketing Hub] ' + c.to + ' — ' + c.title;
    const text = c.to + ': ' + c.title + '\n' + meaning + '\n\n' + rows.map(function (x) { return x[0] + ': ' + x[1]; }).join('\n') +
      '\n\nOpen the dashboard: ' + CONFIG.DASHBOARD_URL;
    const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#15181d;max-width:620px">' +
      '<div style="background:#00396b;color:#fff;padding:14px 18px;border-radius:10px 10px 0 0;border-bottom:4px solid #e9b94f">' +
      '<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;opacity:.8">Bags and Gloves · Marketing Team Hub</div>' +
      '<div style="font-size:18px;font-weight:bold;margin-top:2px">' + esc_(c.to) + ' — ' + esc_(c.title) + '</div></div>' +
      '<div style="border:1px solid #e4e7ec;border-top:0;padding:16px 18px;border-radius:0 0 10px 10px">' +
      (meaning ? '<p style="margin:0 0 10px;color:#344054">' + esc_(meaning) + '</p>' : '') +
      '<table style="border-collapse:collapse;width:100%">' +
      rows.map(function (x) {
        return '<tr><td style="padding:5px 12px 5px 0;color:#667085;white-space:nowrap;vertical-align:top">' + esc_(x[0]) +
          '</td><td style="padding:5px 0"><b>' + esc_(x[1]) + '</b></td></tr>';
      }).join('') + '</table>' +
      '<p style="margin-top:16px"><a href="' + esc_(CONFIG.DASHBOARD_URL) + '" style="background:#00396b;color:#fff;padding:9px 14px;border-radius:8px;text-decoration:none;font-weight:bold">Open the dashboard</a></p>' +
      '</div></div>';
    MailApp.sendEmail({ to: to, cc: cc.join(','), subject: subject, body: text, htmlBody: html, name: 'Marketing Team Hub' });
    try { cache.put(dedupe, '1', 120); } catch (_) {}
    return { sent: true, to: [to].concat(cc) };
  } catch (err) {
    return { sent: false, error: String(err && err.message || err) };
  }
}

/* ---------------- changing a task's status from the dashboard ---------------- */

const STATUS_VALUES = ['To do', 'In progress', 'Review', 'Needs rework', 'Waiting approval', 'Ready', 'Done',
                       'Blocked', 'Waiting for info', 'On hold', 'Postponed', 'Cancelled'];
// Dashboard status -> designer sheet status. null = the designer sheet has no such status, so only the Tasks sheet changes
// (and the 15-minute sync leaves it alone until the designer sheet says Approved/Published/Cancelled).
// Postponed uses the designer sheet's own "Deadline Change Requested" flow.
const DESIGNER_STATUS_OUT = { 'To do': 'Briefed', 'In progress': 'In Design', 'Review': 'Draft Submitted', 'Needs rework': 'Revision', 'Done': 'Approved',
                              'Postponed': 'Deadline Change Requested', 'Cancelled': 'Cancelled',
                              'Waiting approval': null, 'Ready': null, 'Blocked': null, 'Waiting for info': null, 'On hold': null };
const TASKS_ONLY = ['Waiting approval', 'Ready', 'Blocked', 'Waiting for info', 'On hold'];
const KEEPS_NOTE = ['Needs rework', 'Waiting approval', 'Ready', 'Blocked', 'Waiting for info', 'On hold', 'Postponed', 'Cancelled'];
const STATUS_MEANING = {
  'Needs rework': 'Changes are needed before this can move on.', 'Waiting approval': 'It is ready and waiting for an approval.',
  'Ready': 'It is approved and ready to publish or hand over.', 'Done': 'It is finished.',
  'Blocked': 'It cannot move forward until something is resolved.', 'Waiting for info': 'It is waiting for information or an answer from someone.',
  'On hold': 'It is paused on purpose for now.', 'Postponed': 'It has been moved to a new date.', 'Cancelled': 'It has been dropped and no longer needs doing.',
  'To do': 'It has not started.', 'In progress': 'Work has started.', 'Review': 'It is being reviewed.'
};

/**
 * POST {action:'setStatus', passcode, status, designerId?, reqId?, title?, project?}
 * Needs the Script property EDIT_PASSCODE (Project settings -> Script properties). Without it editing is switched off.
 * - Task has a Designer ID: the designer sheet is updated (it is the source of truth) and the Tasks row too.
 * - Otherwise the Tasks row is found by Request ID, else by exact title (+ project when given).
 */
function setStatus_(b) {
  const want = String(b.passcode == null ? '' : b.passcode);
  const real = PropertiesService.getScriptProperties().getProperty('EDIT_PASSCODE');
  if (!real) return { ok: false, error: 'Editing is switched off. In Apps Script open Project settings > Script properties and add EDIT_PASSCODE.' };
  const cache = CacheService.getScriptCache();
  const device = String(b.deviceId || 'anon').replace(/[^\w-]/g, '').slice(0, 40) || 'anon';
  const kDev = 'pwfail:' + device, kAll = 'pwfail:all';
  // 10 wrong tries per device and 60 overall in 10 minutes, so one stranger cannot lock the whole team out.
  if (Number(cache.get(kDev) || 0) >= 10 || Number(cache.get(kAll) || 0) >= 60) {
    return { ok: false, error: 'Too many wrong passcodes. Try again in 10 minutes.' };
  }
  if (want !== real) {
    try { cache.put(kDev, String(Number(cache.get(kDev) || 0) + 1), 600); cache.put(kAll, String(Number(cache.get(kAll) || 0) + 1), 600); } catch (_) {}
    return { ok: false, error: 'Wrong passcode.', code: 'passcode' };
  }
  const status = String(b.status || '');
  if (STATUS_VALUES.indexOf(status) < 0) return { ok: false, error: 'Unknown status.' };
  const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const newDue = String(b.newDue || '').trim();
  if (status === 'Postponed' && !/^\d{4}-\d{2}-\d{2}$/.test(newDue)) return { ok: false, error: 'Pick the new date for a postponed task.' };

  const tasks = tasksSheet_();
  const th = headerIndex_(tasks);
  const C = { status: colIdx_(th, 'status'), title: colIdx_(th, 'task'), project: colIdx_(th, 'project'),
              rid: colIdx_(th, 'request id'), did: colIdx_(th, 'designer id'), note: colIdx_(th, 'status note'), due: colIdx_(th, 'due') };
  if (C.status < 0 || C.title < 0) return { ok: false, error: 'Tasks tab layout not recognised.' };
  const rows = tasks.getDataRange().getValues();
  const norm = function (v) { return String(v == null ? '' : v).trim().toLowerCase(); };
  const did = String(b.designerId || '').trim(), rid = String(b.reqId || '').trim();
  let row = -1;
  for (let i = 1; i < rows.length && row < 0; i++) {
    if (did && C.did >= 0 && String(rows[i][C.did]).trim() === did) row = i;
    else if (!did && rid && C.rid >= 0 && String(rows[i][C.rid]).trim() === rid) row = i;
  }
  if (row < 0 && !did) {
    const hits = [];
    for (let i = 1; i < rows.length; i++) {
      if (norm(rows[i][C.title]) !== norm(b.title)) continue;
      if (b.project && C.project >= 0 && norm(rows[i][C.project]) !== norm(b.project)) continue;
      hits.push(i);
    }
    if (!hits.length && b.project) {          // the project name can differ (e.g. translated): fall back to the task name alone
      for (let i = 1; i < rows.length; i++) if (norm(rows[i][C.title]) === norm(b.title)) hits.push(i);
    }
    if (hits.length === 1) row = hits[0];
    else if (hits.length > 1) return { ok: false, error: 'More than one task has this name; change it in the sheet.' };
  }

  // Which designer task is this? The id sent by the dashboard, else the Designer ID on the Tasks row,
  // else an exact (case-insensitive) match of the task name with a designer "Content" (only when it is unique).
  let did2 = did || (row >= 0 && C.did >= 0 ? String(rows[row][C.did] || '').trim() : '');
  let before = row >= 0 ? String(rows[row][C.status]) : '';
  let designerDone = false, designerFound = false, matchedByName = false, designerRowNo = 0, designerCell = null;
  const dshs = designerTabs_();
  for (let ti = 0; ti < dshs.length && !designerFound; ti++) {
    const dsh = dshs[ti];
    const dv = dsh.getDataRange().getValues();
    const dh = dv[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const dId = dh.indexOf('task_id'), dSt = dh.indexOf('status'), dCo = dh.indexOf('content');
    if (dId >= 0 && dSt >= 0) {
      let hit = -1;
      if (did2) {
        for (let i = 1; i < dv.length && hit < 0; i++) if (String(dv[i][dId]).trim() === did2) hit = i;
        if (hit < 0 && did && row < 0 && ti === dshs.length - 1) return { ok: false, error: 'Task not found in the designer sheet.' };
      } else if (dCo >= 0 && b.title) {
        const found = [];
        for (let i = 1; i < dv.length; i++) {
          if (norm(dv[i][dCo]) === norm(b.title) && String(dv[i][dSt]).trim().toLowerCase() !== 'cancelled') found.push(i);
        }
        if (found.length === 1) { hit = found[0]; matchedByName = true; }
      }
      if (hit >= 0) {
        designerFound = true;
        if (String(dv[hit][dSt]).trim().toLowerCase() === 'cancelled') return { ok: false, error: 'This designer task is cancelled.' };
        if (!before) before = String(dv[hit][dSt]);
        const outStatus = DESIGNER_STATUS_OUT[status];
        if (outStatus) {
          safeSet_(dsh, hit + 1, dSt + 1, outStatus);
          designerDone = true; designerRowNo = hit + 1; designerCell = [dsh, hit + 1, dSt + 1, outStatus];
          if (status === 'Postponed') {            // use the designer sheet's own deadline-change columns when it has them
            const put = function (name, val) { const c = dh.indexOf(name); if (c >= 0) safeSet_(dsh, hit + 1, c + 1, val); };
            put('requested_design_due', newDue); put('deadline_request_reason', note || 'Postponed from the dashboard');
            put('deadline_request_status', 'Pending'); put('deadline_request_by', 'Dashboard');
            put('deadline_request_at', Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm'));
          }
        }
        did2 = String(dv[hit][dId]).trim();
      }
    }
  }
  if (row < 0 && !designerDone) return { ok: false, error: TASKS_ONLY.indexOf(status) >= 0 ? '"' + status + '" is kept on the Tasks sheet, but this task is not in it yet. Wait for the next sync or add it there.' : 'Task not found in the Tasks sheet.' };
  if (row >= 0) {
    writeCell_(tasks, row + 1, C.status + 1, status);
    if (C.note >= 0) {
      const keep = KEEPS_NOTE.indexOf(status) >= 0;
      if (keep || String(rows[row][C.note] || '')) writeCell_(tasks, row + 1, C.note + 1, keep ? note : '');
    }
    if (status === 'Postponed' && C.due >= 0) writeCell_(tasks, row + 1, C.due + 1, newDue);
  }
  // Requests log (private tab): keep the status of ad-hoc requests there too.
  let requestsRow = 0;
  try {
    const reqId = rid || (row >= 0 && C.rid >= 0 ? String(rows[row][C.rid] || '').trim() : '');
    if (reqId) {
      const rq = requestsSheet_(), found = findRow_(rq, 'Request ID', reqId);
      if (found) { setCell_(rq, found.row, 'Status', status + (note ? ' — ' + note : '')); setCell_(rq, found.row, 'Status updated', Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm')); requestsRow = found.row; }
    }
  } catch (_) {}
  // Read the cells back, so the dashboard can say for sure what the sheets now hold.
  SpreadsheetApp.flush();
  const checks = [];
  if (row >= 0) checks.push({ sheet: 'Tasks', row: row + 1, value: String(tasks.getRange(row + 1, C.status + 1).getValue()), want: status });
  if (designerCell) checks.push({ sheet: 'Designer', row: designerCell[1], value: String(designerCell[0].getRange(designerCell[1], designerCell[2]).getValue()), want: designerCell[3] });
  const mismatches = checks.filter(function (c) { return c.value !== c.want; });
  if (mismatches.length) logSync_('setStatus', 0, 0, 'WRITE NOT VISIBLE: ' + mismatches.map(function (c) { return c.sheet + ' row ' + c.row + ' holds "' + c.value + '", wanted "' + c.want + '"'; }).join('; '));
  cache.remove('rows'); cache.remove('dfeed');
  const where = (row >= 0 ? 'tasks' : '') + (row >= 0 && designerDone ? ' + ' : '') + (designerDone ? 'designer' : '');
  auditLog_(device, b.title || did2 || rid, before, status + (note ? ' — ' + note : '') + (status === 'Postponed' ? ' → ' + newDue : ''), where + (matchedByName ? ' (matched by name)' : ''));
  let mail = { sent: false, skipped: 'you chose not to email' };
  if (b.notify !== false) {
    const assignee = row >= 0 ? String(rows[row][colIdx_(th, 'assignee')] || '') : String(b.assignee || '');
    mail = notifyStatus_({ title: b.title || String(rows[row] ? rows[row][C.title] : did2), project: b.project || (row >= 0 && C.project >= 0 ? String(rows[row][C.project]) : ''),
                           assignee: assignee, from: before, to: status, note: note, newDue: status === 'Postponed' ? newDue : '', source: 'dashboard' });
  }
  return { ok: true, where: where, tasksRow: row >= 0, designerRow: designerDone, status: status, emailed: !!mail.sent, emailTo: mail.to || [], emailNote: mail.error || mail.skipped || '',
           saved: checks.map(function (c) { return c.sheet + ' sheet, row ' + c.row; }).concat(requestsRow ? ['Requests log, row ' + requestsRow] : []),
           verified: mismatches.length === 0,
           problem: mismatches.map(function (c) { return c.sheet + ' row ' + c.row + ' still shows "' + c.value + '"'; }).join('; ') };
}

/** Live designer rows (only the columns the dashboard needs, as shown in the sheet). Replaces the slower, cached CSV export. */
function designerFeed_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('dfeed');
  if (hit) return JSON.parse(hit);
  const shs = designerTabs_();
  if (!shs.length) throw new Error('Designer tab not found');
  const want = ['Task_ID', 'Publish_Date', 'Design_Due', 'Campaign', 'Content', 'Designer', 'Status', 'Priority'];
  const out = [want], seen = {};
  shs.forEach(function (sh) {
    const vals = sh.getDataRange().getDisplayValues();
    const head = vals[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const idx = want.map(function (w) { return head.indexOf(w.toLowerCase()); });
    if (idx.some(function (i) { return i < 0; })) throw new Error('Designer tab "' + sh.getName() + '" is missing a column');
    vals.slice(1).forEach(function (r) {
      const id = String(r[idx[0]]).trim();
      if (id && !seen[id]) { seen[id] = true; out.push(idx.map(function (i) { return r[i]; })); }
    });
  });
  try { cache.put('dfeed', JSON.stringify(out), 10); } catch (_) {}
  return out;
}

/* ---------------- live calendar ---------------- */

function calendarRows_() {
  const cache = CacheService.getScriptCache();
  // A versioned key avoids serving rows cached before the visibility filter was added.
  const cacheKey = 'cal:visibility-v2:' + CONFIG.CALENDAR_ID;
  const hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);
  const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
  if (!cal) throw new Error('Configured marketing calendar is unavailable');
  const from = new Date(CONFIG.CALENDAR_FROM + 'T00:00:00+07:00');
  const to = new Date(Date.now() + CONFIG.CALENDAR_DAYS_AHEAD * 86400000);
  const byEmail = {};
  Object.keys(CONFIG.PEOPLE).forEach(function (k) { byEmail[CONFIG.PEOPLE[k].email.toLowerCase()] = CONFIG.PEOPLE[k].name; });
  const day = function (dt) { return Utilities.formatDate(dt, CONFIG.TIMEZONE, 'yyyy-MM-dd'); };
  const out = [];
  cal.getEvents(from, to).forEach(function (ev) {
    const visibility = ev.getVisibility();
    if (visibility !== CalendarApp.Visibility.DEFAULT && visibility !== CalendarApp.Visibility.PUBLIC) return;
    const title = ev.getTitle();
    const cat = classifyEvent_(title);
    if (!cat) return;
    const row = { d: '', t: '', title: title, cat: cat };
    if (ev.isAllDayEvent()) {
      row.d = day(ev.getAllDayStartDate());
      const last = day(new Date(ev.getAllDayEndDate().getTime() - 86400000));   // end date is exclusive
      if (last > row.d) row.end = last;
    } else {
      row.d = day(ev.getStartTime());
      row.t = Utilities.formatDate(ev.getStartTime(), CONFIG.TIMEZONE, 'HH:mm');
    }
    const who = [CONFIG.CALENDAR_OWNER_NAME];
    ev.getGuestList().forEach(function (g) {
      const n = byEmail[String(g.getEmail()).toLowerCase()];
      if (n && who.indexOf(n) < 0) who.push(n);
    });
    row.who = who;
    out.push(row);
  });
  out.sort(function (a, b) { return (a.d + (a.t || '00:00')).localeCompare(b.d + (b.t || '00:00')); });
  try { cache.put(cacheKey, JSON.stringify(out), 60); } catch (_) {}   // 100 KB cache limit: large calendars simply skip the cache
  return out;
}

function cell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  return v == null ? '' : String(v);
}

/* ---------------- handling a request ---------------- */

function submit_(b) {
  if (b.website) return { ok: true, id: 'REQ-IGNORED' };           // honeypot: bots fill hidden fields
  const r = validate_(b);
  const person = CONFIG.PEOPLE[r.assigneeId];

  const requests = requestsSheet_();
  const existing = findRow_(requests, 'Client ID', r.clientId);
  if (existing) return { ok: true, id: existing.id, assigneeName: person.name, emailed: true, duplicate: true };

  rateLimit_(r.email);

  const now = new Date();
  const id = nextId_(now);
  const details = r.details.map(function (d) { return d.label + ': ' + d.value; }).join('\n');

  // 1. Task row first, so the dashboard shows it even if email fails.
  const tasks = tasksSheet_();
  const cols = headerIndex_(tasks);
  const width = tasks.getLastColumn();
  const row = new Array(width).fill('');
  const put = function (prefix, value) { const i = colIdx_(cols, prefix); if (i >= 0) row[i] = value; };
  put('project', CONFIG.PROJECT_NAME);
  put('task', r.title);
  put('assignee', person.name);
  put('status', 'To do');
  put('due', r.deadline);
  put('priority', r.priority);
  put('notes', id + ' · ' + r.typeLabel + ' · requested by ' + r.name + ' (' + r.dept + ')');
  put('type', 'Ad-hoc');
  put('requested', r.name + ' (' + r.dept + ')');
  put('hours', r.estHours);
  put('affects', r.affects);
  put('request id', id);
  const taskRow = tasks.getLastRow() + 1;
  const target = tasks.getRange(taskRow, 1, 1, width);
  setTextValues_(target, [row.map(safe_)]);                        // text only: no formulas, dates stay yyyy-mm-dd

  // 2. Private full log.
  const log = [id, r.clientId, Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm'), r.name, r.email,
    r.dept, r.contact, r.typeLabel, r.title, r.description, details, r.links, r.deadline, r.urgency,
    r.urgentReason, r.priority, person.name, r.estHours, r.affects, 'pending', 'pending', 'To do', ''];
  while (log.length < REQUEST_COLS.length) log.push('');          // always exactly as wide as the Requests range
  log.length = REQUEST_COLS.length;
  const lr = requests.getRange(requests.getLastRow() + 1, 1, 1, REQUEST_COLS.length);
  try { setTextValues_(lr, [log.map(safe_)]); }
  catch (err) {                                                     // do not leave a half-saved request behind: a retry would create a duplicate task
    try { tasks.deleteRow(taskRow); } catch (_) {}
    throw err;
  }
  const logRow = requests.getLastRow();

  CacheService.getScriptCache().remove('rows');

  // 3. Email.
  let emailed = true, emailError = '';
  try {
    sendEmails_(id, r, person, details);
  } catch (err) {
    emailed = false;
    emailError = String(err && err.message || err);
  }

  // 4. Calendar. A failure here never blocks the request; it is reported and logged.
  let calendarAdded = false, calendarNote = CONFIG.ADD_TO_CALENDAR ? '' : 'off';
  if (CONFIG.ADD_TO_CALENDAR) {
    try {
      calendarNote = 'event ' + addToCalendar_(id, r, person);
      calendarAdded = true;
    } catch (err) {
      calendarNote = 'FAILED: ' + String(err && err.message || err);
    }
  }
  setCell_(requests, logRow, 'Email status', emailed ? 'sent' : 'FAILED: ' + emailError);
  setCell_(requests, logRow, 'Calendar', calendarNote);

  return { ok: true, id: id, assigneeName: person.name, emailed: emailed, emailError: emailed ? '' : emailError,
           calendarAdded: calendarAdded };
}

function validate_(b) {
  const str = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };
  const req = b.requester || {};
  const r = {
    clientId: str(b.clientId, 80),
    name: str(req.name, 100), email: str(req.email, 150).toLowerCase(),
    dept: str(req.dept, 80), contact: str(req.contact, 100),
    typeLabel: str(b.type && b.type.label, 80),
    title: str(b.title, 150), description: str(b.description, 4000),
    links: str(b.links, 2000),
    deadline: str(b.deadline, 10), urgency: str(b.urgency, 20), urgentReason: str(b.urgentReason, 1000),
    priority: str(b.priority, 10), assigneeId: str(b.assigneeId, 30),
    estHours: Number(b.estHours) > 0 ? String(Number(b.estHours)) : '',
    affects: str(b.affects, 100),
    details: (Array.isArray(b.details) ? b.details : []).slice(0, 40).map(function (d) {
      return { label: str(d.label, 80), value: str(d.value, 1000) };
    })
  };
  if (!r.clientId) throw new Error('Missing request id');
  if (!r.name || !r.dept || !r.typeLabel || !r.title || !r.description) throw new Error('Please fill in all required fields');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) throw new Error('Please enter a valid email address');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.deadline)) throw new Error('Please choose a valid deadline');
  if (['High', 'Medium', 'Low'].indexOf(r.priority) < 0) throw new Error('Invalid priority');
  const person = CONFIG.PEOPLE[r.assigneeId];
  if (!person) throw new Error('Unknown assignee');
  if (/^REPLACE_/.test(person.email) || /^REPLACE_/.test(CONFIG.MANAGER_EMAIL)) {
    throw new Error('Email addresses are not configured yet. Ask the admin to finish setup (SETUP.md).');
  }
  return r;
}

function rateLimit_(email) {
  const cache = CacheService.getScriptCache();
  const key = 'rl:' + email;
  const n = Number(cache.get(key) || 0);
  if (n >= CONFIG.RATE_LIMIT_PER_HOUR) throw new Error('Too many requests from this email. Please try again later.');
  cache.put(key, String(n + 1), 3600);
}

function nextId_(now) {
  const day = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyMMdd');
  const props = PropertiesService.getScriptProperties();
  const key = 'seq_' + day;
  const n = Number(props.getProperty(key) || 0) + 1;
  props.setProperty(key, String(n));
  return 'REQ-' + day + '-' + ('00' + n).slice(-3);
}

/* ---------------- calendar ---------------- */

/** All-day event on the deadline, in the deployer's calendar with the assignee invited (appears on their calendar). */
function addToCalendar_(id, r, person) {
  const p = r.deadline.split('-').map(Number);
  const day = new Date(p[0], p[1] - 1, p[2]);
  const cal = CalendarApp.getDefaultCalendar();
  const title = (r.priority === 'High' ? '[URGENT] ' : '') + '[' + id + '] ' + r.title;
  const description = 'Marketing request ' + id + ' (' + r.typeLabel + ')\n' +
    'Requested by: ' + r.name + ' · ' + r.dept + ' · ' + r.email + (r.contact ? ' · ' + r.contact : '') + '\n' +
    'Priority: ' + r.priority + (r.urgentReason ? ' — ' + r.urgentReason : '') + '\n\n' +
    r.description + (r.links ? '\n\nLinks:\n' + r.links : '') + '\n\nDashboard: ' + CONFIG.DASHBOARD_URL;
  const owner = Session.getEffectiveUser().getEmail().toLowerCase();
  const options = { description: description };
  if (person.email.toLowerCase() !== owner) options.guests = person.email;   // sendInvites stays false: the request email already went out
  const ev = cal.createAllDayEvent(title, day, options);
  ev.addPopupReminder(24 * 60);   // 1 day before
  return ev.getId();
}

/* ---------------- email ---------------- */

function sendEmails_(id, r, person, details) {
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Daily email quota reached - the task is on the dashboard but no email was sent.');
  const seen = {};
  seen[person.email.toLowerCase()] = true;                // the assignee is the To, never repeated
  const unique = function (list) {
    return list.filter(function (e) {
      const k = String(e || '').toLowerCase();
      if (!k || /^replace_/.test(k) || seen[k]) return false;
      seen[k] = true;
      return true;
    });
  };
  const cc = unique([CONFIG.MANAGER_EMAIL].concat(CONFIG.ALWAYS_CC));
  const bcc = unique(CONFIG.BCC_WHOLE_TEAM ? Object.keys(CONFIG.PEOPLE).map(function (k) { return CONFIG.PEOPLE[k].email; }) : []);
  const flag = r.priority === 'High' ? '[URGENT] ' : '';
  const subject = flag + '[Marketing Request ' + id + '] ' + r.title;
  const rows = [
    ['Request ID', id], ['Type', r.typeLabel], ['Assigned to', person.name],
    ['Deadline', r.deadline], ['Priority', r.priority + (r.urgentReason ? ' — ' + r.urgentReason : '')],
    ['Requested by', r.name + ' · ' + r.dept], ['Reply to', r.email + (r.contact ? ' · ' + r.contact : '')]
  ];
  const text = 'New marketing request ' + id + '\n\n' +
    rows.map(function (x) { return x[0] + ': ' + x[1]; }).join('\n') +
    '\n\nWhat is needed:\n' + r.description +
    (details ? '\n\nDetails:\n' + details : '') + (r.links ? '\n\nLinks:\n' + r.links : '') +
    '\n\nThe task is already on the Marketing Team Hub dashboard. Reply to this email to reach the requester.';
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#15181d;max-width:640px">' +
    '<div style="background:#00396b;color:#fff;padding:14px 18px;border-radius:10px 10px 0 0;border-bottom:4px solid #e9b94f">' +
    '<div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;opacity:.8">Bags and Gloves · Marketing Request Desk</div>' +
    '<div style="font-size:18px;font-weight:bold;margin-top:2px">' + esc_(flag + r.title) + '</div></div>' +
    '<div style="border:1px solid #e4e7ec;border-top:0;padding:16px 18px;border-radius:0 0 10px 10px">' +
    '<table style="border-collapse:collapse;width:100%">' +
    rows.map(function (x) {
      return '<tr><td style="padding:5px 12px 5px 0;color:#667085;white-space:nowrap;vertical-align:top">' + esc_(x[0]) +
        '</td><td style="padding:5px 0"><b>' + esc_(x[1]) + '</b></td></tr>';
    }).join('') + '</table>' +
    '<h3 style="margin:16px 0 4px;font-size:14px">What is needed</h3><div style="white-space:pre-wrap">' + esc_(r.description) + '</div>' +
    (details ? '<h3 style="margin:16px 0 4px;font-size:14px">Details</h3><div style="white-space:pre-wrap">' + esc_(details) + '</div>' : '') +
    (r.links ? '<h3 style="margin:16px 0 4px;font-size:14px">Links</h3><div style="white-space:pre-wrap">' + esc_(r.links) + '</div>' : '') +
    '<p style="color:#667085;font-size:12px;margin-top:18px">This task is already on the Marketing Team Hub dashboard. ' +
    'Reply to this email to reach the requester directly.</p></div></div>';

  MailApp.sendEmail({
    to: person.email, cc: cc.join(','), bcc: bcc.join(','), replyTo: r.email,
    subject: subject, body: text, htmlBody: html, name: 'Marketing Request Desk'
  });

  if (CONFIG.CONFIRM_TO_REQUESTER) {
    MailApp.sendEmail({
      to: r.email, replyTo: CONFIG.ALWAYS_CC[0] || person.email,
      subject: 'We received your request ' + id + ': ' + r.title,
      name: 'Marketing Request Desk',
      body: 'Hi ' + r.name + ',\n\nThank you. Your marketing request ' + id + ' has been assigned to ' + person.name +
        '. Requested deadline: ' + r.deadline + '.\n\nIf anything changes, reply to this email or write to ' +
        (CONFIG.ALWAYS_CC[0] || 'the marketing team') + ' and quote the request ID.\n\nBags and Gloves Marketing Team'
    });
  }
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ---------------- sheet helpers ---------------- */

function setCell_(sh, row, headerName, value) {
  const c = headerIndex_(sh).indexOf(headerName.toLowerCase());
  if (c >= 0) safeSet_(sh, row, c + 1, value);
}
function safe_(v) { return v == null ? '' : String(v); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
/** Every designer tab that exists (same columns in each). */
function designerTabs_() {
  const ss = SpreadsheetApp.openById(CONFIG.DESIGNER_SHEET_ID);
  const out = [];
  (CONFIG.DESIGNER_TABS || [CONFIG.DESIGNER_TAB]).forEach(function (n) { const sh = ss.getSheetByName(n); if (sh) out.push(sh); });
  return out;
}
function ss_() { return SpreadsheetApp.openById(CONFIG.TASKS_SHEET_ID); }
function tasksSheet_() { const s = ss_(); return s.getSheetByName(CONFIG.TASKS_TAB) || s.getSheets()[0]; }
function requestsSheet_() {
  const s = ss_();
  let sh = s.getSheetByName(CONFIG.REQUESTS_TAB);
  if (!sh) {
    sh = s.insertSheet(CONFIG.REQUESTS_TAB);
    sh.getRange(1, 1, 1, REQUEST_COLS.length).setValues([REQUEST_COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  // Older Requests tabs may lack newer columns (e.g. Calendar): add them to the header so they line up with the data.
  const header = headerIndex_(sh);
  REQUEST_COLS.forEach(function (name, i) {
    if (header.indexOf(name.toLowerCase()) < 0) sh.getRange(1, i + 1).setValue(name).setFontWeight('bold');
  });
  return sh;
}
function headerIndex_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
}
function colIdx_(header, prefix) {
  const exact = header.indexOf(prefix);          // "status" must not pick up "status note"
  if (exact >= 0) return exact;
  for (let i = 0; i < header.length; i++) if (header[i].indexOf(prefix) === 0) return i;
  return -1;
}
function findRow_(sh, headerName, value) {
  const last = sh.getLastRow();
  if (last < 2) return null;
  const header = headerIndex_(sh);
  const c = header.indexOf(headerName.toLowerCase());
  if (c < 0) return null;
  const vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  for (let i = 0; i < vals.length; i++) if (String(vals[i][c]) === value) return { id: String(vals[i][0]), row: i + 2 };
  return null;
}

/* ---------------- one-time setup + tests (run from the Apps Script editor) ---------------- */

/** Run once: adds missing columns to the Tasks tab, creates the Requests tab, checks the config. */

/* ---------------- Designer Automation -> Tasks status sync ---------------- */

// Designer status -> Tasks status. Cancelled / unknown statuses return '' = leave the row alone.
function designerStatusToTask_(s) {
  switch (String(s || '').trim().toLowerCase()) {
    case 'briefed': return 'To do';
    case 'in design': return 'In progress';
    case 'draft submitted': case 'draft': return 'Review';
    case 'revision': case 'revision requested': return 'Needs rework';
    case 'deadline change requested': return 'Postponed';
    case 'approved': case 'scheduled': case 'published': return 'Done';
    case 'cancelled': case 'canceled': return 'Cancelled';
    default: return '';
  }
}

function designerProject_(campaign, title) {
  const c = String(campaign || '').toLowerCase(), t = String(title || '').toLowerCase();
  let id = 'content';
  if (/\bnewsletter\b/.test(t)) id = 'newsletter';
  else if (c.indexOf('30th anniversary') >= 0) id = 'anniversary';
  else if (c.indexOf('woon') >= 0 || c.indexOf('ceo') >= 0) id = 'ceo-lens';
  else if (c.indexOf('house brand') >= 0) id = 'house-brand';
  else if (c.indexOf('10.10') >= 0) id = 'd1010';
  else if (/\bads\b/.test(c) || /^\[ads\]/.test(t)) id = 'paid-ads';
  else if (/\bline\b/.test(c) || /^\[line/.test(t)) id = 'line-oa';
  return CONFIG.PROJECT_NAMES[id];
}

var MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// Designer dates arrive as a Date, "2026-09-14" or "28 Aug 2026". Returns 'yyyy-MM-dd' or ''.
function normDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const t = String(v == null ? '' : v).trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);                // 05/01/2027 = 5 Jan 2027 (day first)
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{4})$/);
  if (m && MONTHS_[m[2].toLowerCase()]) return m[3] + '-' + ('0' + MONTHS_[m[2].toLowerCase()]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

/**
 * Keeps the Tasks sheet in step with the Designer Automation sheet (Communication Calendar tab):
 *  - ADD:    every designer row published on/after DESIGNER_FROM that is not cancelled and not yet in Tasks becomes a task row.
 *  - UPDATE: rows created by the sync (Notes start with DESIGNER_NOTE) follow the designer sheet for status, due, assignee, title and publish date.
 *            Rows you linked by hand (typed a Designer ID yourself) only get their Status updated; your wording is kept.
 *  - A linked row whose designer task is cancelled is marked "CANCELLED ·" in Notes (the dashboard hides it).
 * Safety: runs under the script lock, refuses to run if the designer tab looks empty, takes a daily backup of the Tasks tab first,
 * writes everything as plain text (no formulas), stops after SYNC_BUDGET_MS and picks up where it left off next run,
 * and records every run in the "Sync log" tab (an email goes to the script owner when a run fails, at most once a day).
 * Run once by hand to test, and run installDesignerSync() once to keep it running automatically.
 */
function syncFromDesigner() {
  try {
    return withLock_(syncDesignerCore_, 30000);
  } catch (err) {
    const msg = String(err && err.message || err);
    logSync_('sync', 0, 0, 'ERROR: ' + msg);
    notifyOwner_('Designer sync failed', 'The Designer Automation → Tasks sync failed:\n\n' + msg + '\n\nSee the "Sync log" tab. Nothing was deleted.');
    return { added: 0, updated: 0, error: msg };
  }
}

function syncDesignerCore_() {
  const t0 = Date.now();
  const tasks = tasksSheet_();
  let th = headerIndex_(tasks);
  ['Designer ID', 'Publish date'].forEach(function (name) {
    if (colIdx_(th, name.toLowerCase()) < 0) { tasks.getRange(1, tasks.getLastColumn() + 1).setValue(name).setFontWeight('bold'); th = headerIndex_(tasks); }
  });
  const C = {};
  ['project', 'task', 'assignee', 'status', 'due', 'priority', 'notes', 'designer id', 'publish'].forEach(function (k) { C[k] = colIdx_(th, k); });
  ['project', 'task', 'assignee', 'status', 'due', 'priority', 'notes'].forEach(function (k) {
    if (C[k] < 0) throw new Error('Tasks tab is missing the "' + k + '" column.');
  });

  const dshs = designerTabs_();
  if (!dshs.length) throw new Error('Designer tab not found: ' + CONFIG.DESIGNER_TABS.join(', '));
  const D = { task_id: 0, publish_date: 1, design_due: 2, campaign: 3, content: 4, designer: 5, status: 6, priority: 7 };
  const designer = {};
  let designerRows = 0;
  dshs.forEach(function (dsh) {                                   // every designer tab (Communication Calendar, 2027, ...)
    const dv = dsh.getDataRange().getValues();
    const dh = dv[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const ix = Object.keys(D).map(function (k) { return dh.indexOf(k); });
    Object.keys(D).forEach(function (k, n) { if (ix[n] < 0) throw new Error('Designer tab "' + dsh.getName() + '" is missing the "' + k + '" column.'); });
    dv.slice(1).forEach(function (r) {
      const id = String(r[ix[0]]).trim();
      if (!id) return;
      designerRows++;
      if (!designer[id]) designer[id] = ix.map(function (i) { return r[i]; });
    });
  });
  if (designerRows < 5) throw new Error('Designer tab looks empty (' + designerRows + ' rows). Sync skipped to protect the Tasks sheet.');

  backupTasksOncePerDay_();

  const rows = tasks.getDataRange().getValues();
  const width = tasks.getLastColumn();
  const seen = {};
  let updated = 0, added = 0, partial = false;
  const set = function (i, key, value) {
    if (C[key] < 0 || partial) return;
    if (Date.now() - t0 > SYNC_BUDGET_MS) { partial = true; return; }
    const cur = rows[i][C[key]];
    if (String(cur instanceof Date ? normDate_(cur) : cur).trim() === String(value).trim()) return;
    writeCell_(tasks, i + 1, C[key] + 1, value);
    updated++;
  };

  for (let i = 1; i < rows.length && !partial; i++) {
    const id = C['designer id'] >= 0 ? String(rows[i][C['designer id']] || '').trim() : '';
    if (!id) continue;
    seen[id] = true;
    const r = designer[id];
    if (!r) continue;
    const notes = String(rows[i][C.notes] || '');
    const managed = notes.indexOf(CONFIG.DESIGNER_NOTE) === 0 || notes.indexOf('CANCELLED') === 0;
    if (notes.indexOf('CANCELLED') === 0 && String(r[D.status]).trim().toLowerCase() !== 'cancelled') set(i, 'notes', CONFIG.DESIGNER_NOTE + ' ' + id);   // legacy marker
    const want = designerStatusToTask_(r[D.status]);          // includes Cancelled and Postponed
    const cur = String(rows[i][C.status] || '').trim();
    const keepOwn = TASKS_ONLY.indexOf(cur) >= 0 && want !== 'Done' && want !== 'Cancelled';   // these exist only on the Tasks sheet: do not wipe them
    if (want && !keepOwn) set(i, 'status', want);
    if (want === 'Cancelled') continue;
    if (managed) {
      set(i, 'task', String(r[D.content]).trim());
      set(i, 'assignee', String(r[D.designer]).trim());
      set(i, 'due', normDate_(r[D.design_due]));
      set(i, 'publish', normDate_(r[D.publish_date]));
    }
  }

  // Add designer tasks that are not in Tasks yet (skipped on a partial run: finish the updates first).
  const fresh = [];
  if (!partial) Object.keys(designer).forEach(function (id) {
    if (seen[id]) return;
    const r = designer[id];
    const status = String(r[D.status]).trim().toLowerCase();
    const publish = normDate_(r[D.publish_date]);
    const content = String(r[D.content]).trim();
    if (status === 'cancelled' || !content || !publish || publish < CONFIG.DESIGNER_FROM) return;
    const row = new Array(width).fill('');
    const put = function (key, value) { if (C[key] >= 0) row[C[key]] = String(value); };
    const pri = String(r[D.priority]).trim();
    put('project', designerProject_(r[D.campaign], content));
    put('task', content);
    put('assignee', String(r[D.designer]).trim());
    put('status', designerStatusToTask_(r[D.status]) || 'To do');
    put('due', normDate_(r[D.design_due]));
    put('priority', /^(high|medium|low)$/i.test(pri) ? pri.charAt(0).toUpperCase() + pri.slice(1).toLowerCase() : 'Medium');
    put('notes', CONFIG.DESIGNER_NOTE + ' ' + id);
    put('designer id', id);
    put('publish', publish);
    fresh.push(row);
  });
  for (let off = 0; off < fresh.length; off += 100) {            // chunks keep each write small
    const chunk = fresh.slice(off, off + 100);
    const target = tasks.getRange(tasks.getLastRow() + 1, 1, chunk.length, width);
    setTextValues_(target, chunk);                                // text only: no formulas
  }
  added = fresh.length;
  if (added || updated) { CacheService.getScriptCache().remove('rows'); CacheService.getScriptCache().remove('dfeed'); }   // dashboard sees the change straight away
  logSync_('sync', added, updated, partial ? 'PARTIAL: time budget reached, continues next run' : 'ok');
  Logger.log('Designer sync: ' + added + ' task(s) added, ' + updated + ' cell(s) updated' + (partial ? ' (partial)' : '') + '.');
  return { added: added, updated: updated, partial: partial };
}

/* ---------------- edits made directly in the sheets are copied to the other sheet straight away ---------------- */

// Status text typed in a sheet -> the dashboard's status (anything else is ignored)
function statusFromText_(v) {
  const k = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const map = { 'to do': 'To do', 'todo': 'To do', 'in progress': 'In progress', 'doing': 'In progress', 'review': 'Review', 'done': 'Done',
                'needs rework': 'Needs rework', 'rework': 'Needs rework', 'revision': 'Needs rework',
                'waiting approval': 'Waiting approval', 'waiting for approval': 'Waiting approval', 'awaiting approval': 'Waiting approval',
                'ready': 'Ready', 'ready to publish': 'Ready', 'scheduled': 'Ready',
                'blocked': 'Blocked', 'waiting for info': 'Waiting for info', 'waiting': 'Waiting for info', 'waiting for client': 'Waiting for info',
                'on hold': 'On hold', 'hold': 'On hold', 'paused': 'On hold',
                'postponed': 'Postponed', 'delayed': 'Postponed', 'cancelled': 'Cancelled', 'canceled': 'Cancelled' };
  return map[k] || '';
}

/**
 * Installable onEdit trigger on the TASKS sheet (see installEditSync). When someone changes a Status cell, the same status is
 * written to the Designer Automation sheet (matched by Designer ID, else a unique exact title match), so the two never disagree.
 * Edits made by the script itself never fire this, so there are no loops.
 */
function onTasksEdit(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet();
    if (sh.getName() !== CONFIG.TASKS_TAB) return;
    const th = headerIndex_(sh);
    const cS = colIdx_(th, 'status') + 1, cT = colIdx_(th, 'task') + 1, cD = colIdx_(th, 'designer id') + 1;
    if (!cS || e.range.getColumn() > cS || e.range.getColumn() + e.range.getNumColumns() - 1 < cS) return;
    const first = Math.max(2, e.range.getRow()), last = Math.min(e.range.getRow() + e.range.getNumRows() - 1, first + 199);
    withLock_(function () {
      const notified = {};
      designerTabs_().forEach(function (dsh) {
      const dv = dsh.getDataRange().getValues();
      const dh = dv[0].map(function (h) { return String(h).trim().toLowerCase(); });
      const dId = dh.indexOf('task_id'), dSt = dh.indexOf('status'), dCo = dh.indexOf('content');
      if (dId < 0 || dSt < 0) return;
      for (let r = first; r <= last; r++) {
        const status = statusFromText_(sh.getRange(r, cS).getValue());
        if (!status) continue;
        if (last - first < 3 && !notified[r]) {       // a few rows at most: never mass-mail from a paste
          notified[r] = true;
          const oldText = e.oldValue !== undefined && e.range.getNumRows() === 1 ? statusFromText_(e.oldValue) : '';
          if (oldText !== status) {
            const cA = colIdx_(th, 'assignee') + 1, cP = colIdx_(th, 'project') + 1, cN = colIdx_(th, 'status note') + 1, cU = colIdx_(th, 'due') + 1;
            notifyStatus_({ title: String(sh.getRange(r, cT).getValue() || ''), project: cP ? String(sh.getRange(r, cP).getValue() || '') : '',
                            assignee: cA ? String(sh.getRange(r, cA).getValue() || '') : '', from: oldText, to: status,
                            note: cN ? String(sh.getRange(r, cN).getValue() || '') : '', newDue: status === 'Postponed' && cU ? String(sh.getRange(r, cU).getValue() || '') : '', source: 'typed in the Tasks sheet' });
          }
        }
        let did = cD ? String(sh.getRange(r, cD).getValue() || '').trim() : '';
        let hit = -1;
        for (let i = 1; i < dv.length && did && hit < 0; i++) if (String(dv[i][dId]).trim() === did) hit = i;
        if (!did && dCo >= 0 && cT) {
          const title = String(sh.getRange(r, cT).getValue() || '').trim().toLowerCase();
          const found = [];
          for (let i = 1; i < dv.length; i++) if (title && String(dv[i][dCo]).trim().toLowerCase() === title) found.push(i);
          if (found.length === 1) hit = found[0];
        }
        if (hit < 0) continue;
        const cur = String(dv[hit][dSt]).trim();
        if (cur.toLowerCase() === 'cancelled' || designerStatusToTask_(cur) === status) continue;
        const out = DESIGNER_STATUS_OUT[status];
        if (!out || status === 'Postponed') continue;     // Blocked has no designer status; Postponed needs a new date, so use the dashboard
        safeSet_(dsh, hit + 1, dSt + 1, out);
        auditLog_('sheet edit', String(dv[hit][dId]), cur, status, 'tasks sheet -> designer sheet');
      }
      });
      CacheService.getScriptCache().remove('rows'); CacheService.getScriptCache().remove('dfeed');
    }, 20000);
  } catch (err) {
    logSync_('onTasksEdit', 0, 0, 'ERROR: ' + String(err && err.message || err));
  }
}

/** Installable onEdit trigger on the DESIGNER sheet: a Status change there is copied to the matching Tasks row at once. */
function onDesignerEdit(e) {
  try {
    if (!e || !e.range) return;
    const dsh = e.range.getSheet();
    if (CONFIG.DESIGNER_TABS.indexOf(dsh.getName()) < 0) return;
    const dh = headerIndex_(dsh);
    const cS = dh.indexOf('status') + 1, cI = dh.indexOf('task_id') + 1;
    if (!cS || !cI || e.range.getColumn() > cS || e.range.getColumn() + e.range.getNumColumns() - 1 < cS) return;
    const first = Math.max(2, e.range.getRow()), last = Math.min(e.range.getRow() + e.range.getNumRows() - 1, first + 199);
    withLock_(function () {
      const tasks = tasksSheet_();
      const th = headerIndex_(tasks);
      const tS = colIdx_(th, 'status') + 1, tD = colIdx_(th, 'designer id') + 1;
      if (!tS || !tD) return;
      const tv = tasks.getDataRange().getValues();
      for (let r = first; r <= last; r++) {
        const id = String(dsh.getRange(r, cI).getValue() || '').trim();
        const want = designerStatusToTask_(dsh.getRange(r, cS).getValue());
        if (!id || !want) continue;
        for (let i = 1; i < tv.length; i++) {
          if (String(tv[i][tD - 1]).trim() !== id || String(tv[i][tS - 1]).trim() === want) continue;
          writeCell_(tasks, i + 1, tS, want);
          auditLog_('sheet edit', id, String(tv[i][tS - 1]), want, 'designer sheet -> tasks sheet');
        }
      }
      CacheService.getScriptCache().remove('rows'); CacheService.getScriptCache().remove('dfeed');
    }, 20000);
  } catch (err) {
    logSync_('onDesignerEdit', 0, 0, 'ERROR: ' + String(err && err.message || err));
  }
}

/** Run once (and approve the permissions): copies a Status typed in the Tasks sheet to the Designer sheet, and the other way round, instantly. */
function installEditSync() {
  removeEditSync();
  ScriptApp.newTrigger('onTasksEdit').forSpreadsheet(ss_()).onEdit().create();
  ScriptApp.newTrigger('onDesignerEdit').forSpreadsheet(SpreadsheetApp.openById(CONFIG.DESIGNER_SHEET_ID)).onEdit().create();
  Logger.log('Edit sync installed: Tasks and Designer statuses now follow each other when edited.');
}
function removeEditSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const h = t.getHandlerFunction();
    if (h === 'onTasksEdit' || h === 'onDesignerEdit') ScriptApp.deleteTrigger(t);
  });
}

/* ---------------- safety helpers ---------------- */

function withLock_(fn, waitMs) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs)) throw new Error('Busy: another update is running. Try again in a moment.');
  try { return fn(); } finally { try { lock.releaseLock(); } catch (_) {} }
}

// Google "typed columns" (a Table with a dropdown / date / number column type) only accept values of that type. When they refuse,
// say exactly which column and value, and what to change, instead of Google's bare "not allowed on cells in typed columns".
function typedHint_(err, sh, col, value) {
  const m = String(err && err.message || err);
  if (!/typed column/i.test(m)) return m;
  let head = '';
  try { head = String(sh.getRange(1, col).getValue()); } catch (_) {}
  return 'The "' + head + '" column of the "' + sh.getName() + '" sheet is a typed column (a table dropdown, date or number column) and refused "' +
    String(value == null ? '' : value).slice(0, 40) + '". Click that column\'s header → Column type → Dropdown and add this value (or set the column type to Plain text). Google said: ' + m;
}
// setValue that explains a typed-column refusal.
function safeSet_(sh, row, col, value) {
  try { sh.getRange(row, col).setValue(value); }
  catch (err) { throw new Error(typedHint_(err, sh, col, value)); }
}
// Plain text wherever the sheet allows it. A typed column refuses a number format ("You can't set the number format of cells in a
// typed column"), so then the value itself is made formula-safe instead.
function safeText_(v) {
  const t = String(v == null ? '' : v);
  return /^[=+\-@]/.test(t) && !/^[-+]?\d[\d.,]*$/.test(t) ? "'" + t : t;
}
function setTextValues_(range, values) {
  let asText = true;
  try { range.setNumberFormat('@'); SpreadsheetApp.flush(); } catch (_) { asText = false; }
  const out = values.map(function (row) { return row.map(function (v) { return asText ? String(v == null ? '' : v) : safeText_(v); }); });
  try { range.setValues(out); }
  catch (err) {
    const m = String(err && err.message || err);
    if (!/typed column/i.test(m)) throw err;
    const sh = range.getSheet();
    if (out.length === 1 && out[0].length === 1) throw new Error(typedHint_(err, sh, range.getColumn(), out[0][0]));
    throw new Error('A typed column of the "' + sh.getName() + '" sheet refused a value while a row was being written (' + m + '). Check the column types of that sheet (header → Column type), or set them to Plain text.');
  }
}
function writeCell_(sh, row, col, value) {
  setTextValues_(sh.getRange(row, col), [[value]]);
}

function logTab_(name, header) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function appendLog_(name, header, values) {
  try {
    const sh = logTab_(name, header);
    sh.appendRow(values.map(function (v) { return String(v == null ? '' : v).replace(/^([=+\-@])/, "'$1"); }));
    if (sh.getLastRow() > LOG_KEEP + 100) sh.deleteRows(2, 100);   // drop the oldest 100 rows
  } catch (_) {}   // logging must never break the real work
}
function logSync_(source, added, updated, note) {
  appendLog_('Sync log', ['Time', 'Source', 'Added', 'Updated', 'Note'], [Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss'), source, added, updated, note]);
}
function auditLog_(device, task, from, to, where) {
  appendLog_('Audit log', ['Time', 'Device', 'Task', 'From', 'To', 'Where'], [Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss'), device, task, from, to, where]);
}

/** One copy of the Tasks tab per day ("Backup yyyy-MM-dd") before the sync writes; the newest BACKUP_KEEP are kept. */
function backupTasksOncePerDay_() {
  try {
    const ss = ss_();
    const name = 'Backup ' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
    if (ss.getSheetByName(name)) return;
    const copy = tasksSheet_().copyTo(ss);
    copy.setName(name);
    const backups = ss.getSheets().filter(function (x) { return /^Backup \d{4}-\d{2}-\d{2}$/.test(x.getName()); })
      .sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
    backups.slice(BACKUP_KEEP).forEach(function (x) { ss.deleteSheet(x); });
  } catch (err) {
    logSync_('backup', 0, 0, 'backup failed: ' + String(err && err.message || err));
  }
}

// Email the script owner about a problem, at most once a day per subject.
function notifyOwner_(subject, body) {
  try {
    const props = PropertiesService.getScriptProperties();
    const key = 'notified_' + subject.replace(/\W+/g, '_');
    const today = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
    if (props.getProperty(key) === today || MailApp.getRemainingDailyQuota() < 1) return;
    props.setProperty(key, today);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[Marketing Hub] ' + subject, body);
  } catch (_) {}
}

/* ---------------- health check ---------------- */

/** Used by ?action=health (booleans only) and by selfTest() (with details in the log). */
function healthReport_(detail) {
  const checks = [];
  const run = function (name, fn) {
    try { const note = fn(); checks.push({ name: name, ok: true, note: note || '' }); }
    catch (err) { checks.push({ name: name, ok: false, note: String(err && err.message || err) }); }
  };
  run('Tasks tab and columns', function () {
    const h = headerIndex_(tasksSheet_());
    ['project', 'task', 'assignee', 'status', 'due', 'priority', 'notes'].forEach(function (k) { if (colIdx_(h, k) < 0) throw new Error('missing column: ' + k); });
    ['designer id', 'publish', 'request id'].forEach(function (k) { if (colIdx_(h, k) < 0) throw new Error('column "' + k + '" missing - run setup()'); });
    return 'ok';
  });
  run('Status editing enabled (EDIT_PASSCODE)', function () {
    if (!PropertiesService.getScriptProperties().getProperty('EDIT_PASSCODE')) throw new Error('EDIT_PASSCODE not set');
  });
  run('Designer sheet readable', function () {
    const shs = designerTabs_();
    if (!shs.length) throw new Error('tab not found');
    return shs.map(function (sh) { return sh.getName() + ': ' + (sh.getLastRow() - 1) + ' rows'; }).join(', ');
  });
  run('Designer sync scheduled', function () {
    if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'syncFromDesigner'; })) throw new Error('not scheduled - run installDesignerSync()');
  });
  run('Edit sync installed (status edits copy between sheets)', function () {
    const hs = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
    if (hs.indexOf('onTasksEdit') < 0 || hs.indexOf('onDesignerEdit') < 0) throw new Error('not installed - run installEditSync()');
  });
  run('Access control: only the marketing list sees the data (run setAccess)', function () { if (!accessConfig_()) throw new Error('NOT set up - the feeds are public. Run setAccess()'); return accessConfig_().emails.length + ' people allowed'; });
  run('Design drive weekly scan (run setupDriveSync, then the office PC job)', function () {
    if (!PropertiesService.getScriptProperties().getProperty('DRIVE_SYNC_KEY')) throw new Error('not set up - run setupDriveSync()');
    const s = driveSummary_(); if (!s) throw new Error('no scan received yet from the office PC');
    if (!driveIndexFile_()) throw new Error('scan index missing or trashed - check the office PC job');
    const days = driveScanAgeDays_(s.scannedAt);
    if (days > 9) throw new Error('last scan ' + days + ' days ago - check last-run.log on the office PC');
    return 'last scan ' + days + ' day(s) ago';
  });
  run('Lead file readable (KPI + lead tracking)', function () { const t = perfTable_(PERF_CFG.LEADS_SHEET_ID, PERF_CFG.LEADS_TAB); return t.rows.length + ' rows'; });
  run('Email automation / Facebook lead file readable', function () { const t = perfTable_(PERF_CFG.EMAIL_SHEET_ID, 'Meta Sources'); return t.rows.length + ' Facebook lead rows'; });
  run('E-commerce tracker readable', function () { const t = perfTable_(PERF_CFG.ECOM_SHEET_ID, 'Promotions'); return t.rows.length + ' promotion rows'; });
  run('Shopee database readable (live feed)', function () { const f = shopeeFeed_(); return f.daily.length + ' daily rows'; });
  run('Calendar readable', function () {
    const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
    if (!cal) throw new Error('calendar not found: ' + CONFIG.CALENDAR_ID);
    return cal.getEvents(new Date(), new Date(Date.now() + 30 * 86400000)).length + ' events in the next 30 days';
  });
  run('Status emails', function () {
    if (!CONFIG.NOTIFY_ON_STATUS) throw new Error('switched off (CONFIG.NOTIFY_ON_STATUS)');
    if (/^REPLACE_/i.test(CONFIG.MANAGER_EMAIL)) throw new Error('MANAGER_EMAIL not set');
    return 'on for: ' + CONFIG.NOTIFY_STATUSES.join(', ');
  });
  run('Email quota', function () {
    const q = MailApp.getRemainingDailyQuota();
    if (q < 10) throw new Error('only ' + q + ' emails left today');
    return q + ' left today';
  });
  run('Email addresses configured', function () {
    const bad = [CONFIG.MANAGER_EMAIL].concat(Object.keys(CONFIG.PEOPLE).map(function (k) { return CONFIG.PEOPLE[k].email; })).filter(function (e) { return /^REPLACE_/.test(e); });
    if (bad.length) throw new Error('still placeholders: ' + bad.length);
  });
  const all = checks.every(function (c) { return c.ok; });
  return detail ? { ok: all, version: SCRIPT_VERSION, checks: checks }
                : { ok: true, healthy: all, version: SCRIPT_VERSION, checks: checks.map(function (c) { return { name: c.name, ok: c.ok }; }) };
}

/** Run from the editor after pasting a new version: logs a plain-English checklist of what works and what needs attention. */
function selfTest() {
  const rep = healthReport_(true);
  Logger.log('Marketing Hub script ' + rep.version + ' — ' + (rep.ok ? 'ALL GOOD' : 'NEEDS ATTENTION'));
  rep.checks.forEach(function (c) { Logger.log((c.ok ? '✔ ' : '✘ ') + c.name + (c.note ? ' — ' + c.note : '')); });
  return rep;
}

/** Run once: creates a time trigger that calls syncFromDesigner() every DESIGNER_SYNC_MINUTES minutes. */
function installDesignerSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncFromDesigner') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncFromDesigner').timeBased().everyMinutes(CONFIG.DESIGNER_SYNC_MINUTES).create();
  Logger.log('Designer sync scheduled every ' + CONFIG.DESIGNER_SYNC_MINUTES + ' minutes.');
}

/** Stops the automatic sync (the tasks already in the sheet stay as they are). */
function removeDesignerSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncFromDesigner') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Designer sync switched off.');
}

/**
 * The Tasks sheet's Status dropdown only allows the values it was created with, so typing a newer status
 * (Blocked, Needs rework ...) would be flagged as invalid. This widens the dropdown to every status the dashboard uses.
 * It never fails setup: tables ("typed columns") may refuse a rule, in which case it says so and you can add the values to the dropdown by hand.
 */
function ensureStatusDropdown_() {
  try {
    const sh = tasksSheet_();
    const c = colIdx_(headerIndex_(sh), 'status');
    if (c < 0) return 'Status dropdown: Status column not found.';
    const range = sh.getRange(2, c + 1, Math.max(sh.getMaxRows() - 1, 1), 1);
    range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS_VALUES, true).setAllowInvalid(true).build());
    SpreadsheetApp.flush(); // Sheets queues writes: force it now so a typed-column refusal is caught HERE, not after the function ends
    return 'Status dropdown widened to: ' + STATUS_VALUES.join(', ') + '.';
  } catch (err) {
    return 'Status dropdown NOT changed - harmless, the column still accepts every status (' + String(err && err.message || err) + '). Add these values to it by hand: ' + STATUS_VALUES.join(', ') + '.';
  }
}

function step_(name, fn) {
  try { const out = fn(); Logger.log('✔ ' + name + (out ? ' — ' + out : '')); return out; }
  catch (err) { Logger.log('✘ ' + name + ' FAILED'); throw new Error('Setup step "' + name + '" failed: ' + String(err && err.message || err)); }
}

function setup() {
  const sh = tasksSheet_();
  step_('Add the extra Tasks columns', function () {
    const header = headerIndex_(sh);
    const added = [];
    EXTRA_TASK_COLS.forEach(function (name) {
      if (colIdx_(header, name.toLowerCase()) < 0) {
        sh.getRange(1, sh.getLastColumn() + 1).setValue(name).setFontWeight('bold');
        added.push(name);
      }
    });
    return added.length ? 'added ' + added.join(', ') : 'already there';
  });
  step_('Prepare the Requests tab', function () { requestsSheet_(); return 'ok'; });
  step_('Status dropdown', function () { return ensureStatusDropdown_(); });
  step_('Calendar permission', function () { CalendarApp.getDefaultCalendar(); return 'ok'; });
  const problems = [];
  if (/^REPLACE_/.test(CONFIG.MANAGER_EMAIL)) problems.push('MANAGER_EMAIL');
  Object.keys(CONFIG.PEOPLE).forEach(function (k) {
    if (/^REPLACE_/.test(CONFIG.PEOPLE[k].email)) problems.push('PEOPLE.' + k + '.email');
  });
  Logger.log(problems.length ? 'Sheet ready, but still fill in: ' + problems.join(', ') : 'Setup complete. Now run testTasksStatusColumn, then deploy as a web app.');
}

/**
 * Finds out which statuses the Tasks sheet's Status column REFUSES (a typed/dropdown column only accepts its own list).
 * It writes each status into the last Tasks row for a moment and then puts the original value back (script edits do not trigger anything).
 * Run it, read the log, then add every refused value to the column's dropdown (header → Column type → Dropdown).
 */
function testTasksStatusColumn() { return testStatusColumn_(tasksSheet_(), 'status', STATUS_VALUES, 'task'); }

/** Same for the Designer Automation sheet, with the statuses the script writes there. */
function testDesignerStatusColumn() {
  const sh = SpreadsheetApp.openById(CONFIG.DESIGNER_SHEET_ID).getSheetByName(CONFIG.DESIGNER_TAB);
  const out = Object.keys(DESIGNER_STATUS_OUT).map(function (k) { return DESIGNER_STATUS_OUT[k]; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  return testStatusColumn_(sh, 'status', out, 'task_id');
}

function testStatusColumn_(sh, statusHeader, values, anchorHeader) {
  const h = headerIndex_(sh);
  const cS = colIdx_(h, statusHeader) + 1, cA = colIdx_(h, anchorHeader) + 1;
  if (!cS || !cA) throw new Error('Columns "' + statusHeader + '" / "' + anchorHeader + '" not found in "' + sh.getName() + '".');
  let row = sh.getLastRow();
  while (row > 1 && !String(sh.getRange(row, cA).getValue()).trim()) row--;
  if (row < 2) throw new Error('"' + sh.getName() + '" has no data row to test on.');
  const cell = sh.getRange(row, cS);
  const original = cell.getValue();
  Logger.log('Testing "' + sh.getName() + '", Status column, row ' + row + ' (it currently holds "' + original + '"). It will be put back afterwards.');
  const refused = [], accepted = [];
  values.forEach(function (v) {
    try { cell.setValue(v); accepted.push(v); Logger.log('✔ accepted: ' + v); }
    catch (err) { refused.push(v); Logger.log('✘ refused: ' + v + '  —  ' + String(err && err.message || err)); }
  });
  let restored = true;
  try { cell.setValue(original); }
  catch (err) {
    restored = false;
    Logger.log('✘ COULD NOT PUT THE ORIGINAL VALUE BACK in "' + sh.getName() + '" row ' + row + ' column ' + cS + ' — please type "' + original + '" there by hand. Google said: ' + String(err && err.message || err));
  }
  if (restored) Logger.log('Original value "' + original + '" restored.');
  if (refused.length && !accepted.length) {
    Logger.log('➜ The script is not allowed to write ANY value into this column (it is a typed table column). Fix: click the column header → Column type → Plain text (or Dropdown that includes the values), or turn the table into a normal range (select the table → Format → Convert to range). Then run this test again.');
  } else if (refused.length) {
    Logger.log('➜ Add the refused values to the column dropdown (click the column header → Column type → Dropdown), then run this test again.');
  } else {
    Logger.log('✔ The Status column accepts every status the script writes.');
  }
  return { row: row, refused: refused, accepted: accepted, restored: restored };
}

/**
 * Read-mostly diagnosis of the typed ("table") columns the script writes to, on the Tasks and Designer sheets.
 * For each important column it reports the dropdown values (if any) and whether the script may write there — by writing the
 * cell's CURRENT value back (no change). Cells that hold formulas are skipped. Run it and send me the whole log.
 */
function diagnoseTypedColumns() {
  const targets = [
    [tasksSheet_(), ['status', 'task', 'due', 'status note', 'designer id', 'notes', 'assignee']],
    [SpreadsheetApp.openById(CONFIG.DESIGNER_SHEET_ID).getSheetByName(CONFIG.DESIGNER_TAB), ['status', 'design_due', 'content', 'requested_design_due', 'deadline_request_status']]
  ];
  targets.forEach(function (t) {
    const sh = t[0];
    if (!sh) { Logger.log('✘ sheet not found'); return; }
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); });
    let row = sh.getLastRow();
    Logger.log('--- "' + sh.getName() + '" (testing on row ' + row + ') ---');
    t[1].forEach(function (name) {
      const c = colIdx_(head.map(function (x) { return x.toLowerCase(); }), name);
      if (c < 0) { Logger.log('· ' + name + ': column not found'); return; }
      const cell = sh.getRange(row, c + 1);
      let dd = 'no dropdown rule';
      try {
        const rule = cell.getDataValidation();
        if (rule) {
          const vals = rule.getCriteriaValues();
          dd = rule.getCriteriaType() + (vals && vals[0] && vals[0].map ? ': ' + vals[0].slice(0, 14).join(', ') : '');
        }
      } catch (e) { dd = 'rule unreadable'; }
      let write;
      try {
        if (String(cell.getFormula() || '')) write = 'skipped (formula)';
        else { cell.setValue(cell.getValue()); write = 'script CAN write'; }
      } catch (err) { write = 'script CANNOT write — ' + String(err && err.message || err); }
      Logger.log('· ' + head[c] + ' (column ' + (c + 1) + '): ' + write + ' | ' + dd);
    });
  });
  Logger.log('Send me this whole log.');
}

/** Run to check the email path: sends one test message to the manager only. */
function testEmail() {
  MailApp.sendEmail({
    to: CONFIG.MANAGER_EMAIL, cc: CONFIG.ALWAYS_CC.join(','),
    subject: '[Marketing Request Desk] Test email',
    body: 'If you can read this, request emails are working. No action needed.'
  });
}

/* =====================================================================================================================
 * 2027 KPI scorecard · lead tracking (marketing + sales) · Facebook leads + email automation · e-commerce pipeline · live Shopee
 * Everything below is READ-ONLY: it never writes to your sheets. Phone numbers, e-mails, contact and company names never leave
 * the sheets: the feeds return counts and sums only (the web app link is public, so nothing personal may be in them).
 * ===================================================================================================================== */

const PERF_CFG = {
  LEADS_SHEET_ID: '1QxBfpgUN-mj_2WQdcvV1DgHfGLba16oHrnK5lUzd5pg',   // "Lead" file (sales team)
  LEADS_TAB: 'Lead', EXHIBITION_TAB: 'lead Exhibition', COMMLOG_TAB: 'Communication Log',
  EMAIL_SHEET_ID: '15VTBXI2GPDKxQdo9wQY_msAec67HuebsZLLdmjuhS7o',   // Email automation + Facebook lead report
  ECOM_SHEET_ID: '1k_CdNEsiRCr0IvFy8lIYzKB-T9Du5cAIzO07obdEq_g',    // Hybrid Lite campaign tracker (e-commerce)
  SHOPEE_SHEET_ID: '1ik6o8u_aLo9AZMit4aodSJh5snKpl342rP7njLbU65E',  // Shopee Performance Database
  SHOPEE_GIDS: { daily: 1828733407, ads: 1408422781, cash: 653929068 },

  // ---- KPI 2027 rules (Marketing KPI 2027 - Criteria & Measurement, 20 Nov 2026) ----
  MIN_ORDER_VALUE: 5000,                       // a Qualified B2B Lead needs a purchase value of at least 5,000 THB
  WEIGHTS: { leads: 35, cpl: 25, growth: 20, assets: 20 },
  // Lead Source (the "Ref. by" column). Order matters: the first match wins. Anything that matches none is reported as "not recognised".
  SOURCES: [
    ['Exhibition', /exhib|thaifex|foodex|foodx|propak|trade ?show|งานแสดง|นิทรรศการ|อีเวนต์|event/i],
    ['LINE OA', /line|ไลน์|^@/i],                                              // '@Telltotake' is the LINE OA handle
    ['Website', /web|เว็บ|rfq|seo|alibaba|อาลีบาบา/i],
    ['Facebook', /facebook|fb\b|meta|เฟซ|instagram|\big\b/i],
    ['Google Ads', /google|adwords|sem\b|ads\b/i],
    ['LinkedIn', /linkedin|ลิงก์อิน/i],
    ['Email', /^e?-?mail\b|email|อีเมล|newsletter|edm\b/i],
    ['Marketing activity', /^mkt\b|marketing|การตลาด|campaign|แคมเปญ/i],
    // Marketing leads that a sales person typed in: the column holds the sales person's name instead of the channel (e.g. "Lit" = Litchy, "K.Woon").
    // Edit this list when a new sales person logs leads. The channel is unknown, so these count as marketing but show under their own label.
    ['Marketing (logged by Sales)', /^(lit|litchy|chommii|boonie|chompoo)\b|^k\.\s*\S+/i]
  ],
  SALES_SOURCED_RE: /sales|ฝ่ายขาย|approach|cold|outbound|visit|เข้าพบ|โทรหา|referral|แนะนำ/i,   // only decides the reason when NO marketing source is recognised (Website, LINE, Facebook... win even if Sales recorded the lead)
  B2C_RE: /b2c|consumer|retail customer|ผู้บริโภค|บุคคลทั่วไป|ลูกค้าทั่วไป|ใช้ในครัวเรือน|household/i,

  // ---- Inputs the sheets do not contain. Fill them in here (Code.gs) and redeploy. 0 / empty = "no data yet". ----
  MARKETING_SPEND: {},                         // monthly marketing spend that counts for CPL, e.g. { '2027-01': 21000, '2027-02': 25500 }  (ads + exhibition + content + tools; NOT salaries)
  DOMESTIC_SALES: { prev: 0, curr: 0 },        // Odoo own-brand domestic sales: prev = year 2569 (2026), curr = year 2570 (2027), THB, excluding OEM
  SKU: { total: 0, complete: 0 },              // SKUs in the SKU Master List / SKUs that have all 4 assets approved by Sales
  SKU_COMPLETE_ON: ''                          // yyyy-mm-dd the day every SKU had all 4 assets (leave empty until it happens)
};

function perfNum_(v) {
  const n = parseFloat(String(v == null ? '' : v).replace(/[,฿\s]/g, ''));
  return isFinite(n) ? n : 0;
}
/** d/m/y (2 or 4 digit year, Buddhist year ok, optional time), ISO and "05 Jan 2027" -> yyyy-mm-dd, else ''. */
function perfDate_(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) return '';
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s|$)/);
  if (m) {
    let y = +m[3]; if (y < 100) y += 2000; if (y > 2400) y -= 543;
    const mo = +m[2], da = +m[1];
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return '';
    return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + da).slice(-2);
  }
  return normDate_(t);
}
function perfToday_() { return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd'); }
function perfDays_(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
function perfTable_(ssId, tab) {
  const sh = SpreadsheetApp.openById(ssId).getSheetByName(tab);
  if (!sh) throw new Error('Tab "' + tab + '" not found');
  const v = sh.getDataRange().getDisplayValues();
  const head = (v[0] || []).map(function (h) { return String(h).trim().toLowerCase(); });
  return { head: head, rows: v.slice(1) };
}
function perfCol_(head, names) {
  for (let i = 0; i < names.length; i++) { const k = head.indexOf(String(names[i]).toLowerCase()); if (k >= 0) return k; }
  return -1;
}
function perfPick_(row, idx) { return idx >= 0 && idx < row.length ? String(row[idx]).trim() : ''; }
function perfBlank_(s) { return !s || /^(select\.\.\.|-|n\/a|none|null)$/i.test(String(s).trim()); }
function perfCount_(obj, key) { obj[key] = (obj[key] || 0) + 1; }
function perfCached_(key, ttl, fn) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (_) {} }
  const out = fn();
  try { cache.put(key, JSON.stringify(out), ttl); } catch (_) {}      // values over 100 KB are simply not cached
  return out;
}
function perfSourceOf_(ref) {
  const t = String(ref || '');
  for (let i = 0; i < PERF_CFG.SOURCES.length; i++) if (PERF_CFG.SOURCES[i][1].test(t)) return PERF_CFG.SOURCES[i][0];
  return '';
}

/* ---------- KPI scoring tables (Department KPI 4 ข้อ) ---------- */
function scoreLeads_(n) { return n > 100 ? 5 : n >= 85 ? 4 : n >= 70 ? 3 : n >= 50 ? 2 : 1; }
function scoreCpl_(c) { return c <= 200 ? 5 : c <= 250 ? 4 : c <= 300 ? 3 : c <= 400 ? 2 : 1; }
function scoreGrowth_(p) { return p >= 100 ? 5 : p >= 70 ? 4 : p >= 40 ? 3 : p >= 10 ? 2 : 1; }
function scoreAssets_(pct, doneOn, year) {
  if (pct >= 100 && doneOn) return doneOn <= year + '-06-30' ? 5 : doneOn <= year + '-09-30' ? 4 : doneOn <= year + '-12-31' ? 3 : 2;
  if (perfToday_() > year + '-12-31') return pct >= 80 ? 2 : 1;      // the year is over: judged on the final percentage
  return null;                                                        // still in progress
}

/* ---------- Marketing + Sales lead tracking (from the Lead file) ---------- */
function leadsReport_(year) {
  const T = perfTable_(PERF_CFG.LEADS_SHEET_ID, PERF_CFG.LEADS_TAB), h = T.head;
  const C = {
    no: perfCol_(h, ['no.', 'no']), company: perfCol_(h, ['company name']), ctype: perfCol_(h, ['customer type']), industry: perfCol_(h, ['industry']),
    cat: perfCol_(h, ['cetagory', 'category']), interest: perfCol_(h, ['customer interests']), icp: perfCol_(h, ['check icp']),
    tel: perfCol_(h, ['telephone']), mob: perfCol_(h, ['mobile']), mail: perfCol_(h, ['e-mail', 'email']), contact: perfCol_(h, ['contact name']),
    d1: perfCol_(h, ['(1st)']), t1: perfCol_(h, ['detail (1st)']), d2: perfCol_(h, ['(2nd)']), t2: perfCol_(h, ['detail (2nd)']), d3: perfCol_(h, ['(3rd)']), t3: perfCol_(h, ['detail (3rd)']),
    value: perfCol_(h, ['value of project']), type: perfCol_(h, ['type']), ref: perfCol_(h, ['ref. by', 'ref by']), status: perfCol_(h, ['status']),
    result: perfCol_(h, ['result']), sale: perfCol_(h, ['sale (฿)', 'sale']), owner: perfCol_(h, ['responsible person']), sent: perfCol_(h, ['sent date'])
  };
  if (C.company < 0 || C.status < 0 || C.ref < 0) throw new Error('Lead tab is missing "Company name", "Status" or "Ref. by"');
  const today = perfToday_(), thisYm = today.slice(0, 7);
  const seen = {}, months = {}, reasons = {}, sources = {}, stages = { New: 0, Contacted: 0, Qualified: 0, Quotation: 0, Won: 0, Lost: 0 };
  const statusCount = {}, owners = {}, missing = { company: 0, businessType: 0, source: 0, status: 0, date: 0 };
  let total = 0, complete = 0, openValue = 0, wonValue = 0, wonCount = 0, lostCount = 0, noStatus = 0, needsFollow = 0, review = 0;
  const bucket = function (ym) {
    return months[ym] || (months[ym] = { ym: ym, total: 0, qualified: 0, bySource: {}, qualifiedBySource: {} });
  };

  T.rows.forEach(function (r) {
    const company = perfPick_(r, C.company);
    if (!company && !perfPick_(r, C.interest) && !perfPick_(r, C.d1)) return;       // an empty spreadsheet row
    total++;
    const d1 = perfDate_(perfPick_(r, C.d1)) || perfDate_(perfPick_(r, C.sent));
    const ym = d1 ? d1.slice(0, 7) : '';
    const ctype = perfPick_(r, C.ctype), industry = perfPick_(r, C.industry);
    const ref = perfBlank_(perfPick_(r, C.ref)) ? '' : perfPick_(r, C.ref), status = perfPick_(r, C.status);   // "Select..." is an unfilled dropdown
    const src = perfSourceOf_(ref);
    const salesSourced = PERF_CFG.SALES_SOURCED_RE.test(ref);
    const value = Math.max(perfNum_(perfPick_(r, C.value)), perfNum_(perfPick_(r, C.sale)));
    const typeNew = /^new/i.test(perfPick_(r, C.type));
    const interest = perfPick_(r, C.interest);
    const details = [perfPick_(r, C.t1), perfPick_(r, C.t2), perfPick_(r, C.t3)].join(' ');
    const hasContact = !!(perfPick_(r, C.mob) || perfPick_(r, C.tel) || perfPick_(r, C.mail) || perfPick_(r, C.contact));

    // data accuracy (KPI 3): the 4 fields the KPI sheet names + the date received
    const okCompany = !!company, okType = !perfBlank_(ctype) || !perfBlank_(industry), okSource = !!ref, okStatus = !!status, okDate = !!d1;
    if (!okCompany) missing.company++; if (!okType) missing.businessType++; if (!okSource) missing.source++; if (!okStatus) missing.status++; if (!okDate) missing.date++;
    if (okCompany && okType && okSource && okStatus && okDate) complete++;

    // Qualified B2B Lead: every rule must pass (page 2 of the KPI document)
    let why = '';
    if (!okSource) why = 'No lead source';
    else if (!src) why = salesSourced ? 'Found by Sales (not a marketing lead)' : 'Source not recognised';   // a recognised marketing source always counts, even when Sales typed the row in
    else if (PERF_CFG.B2C_RE.test(ctype)) why = 'B2C / consumer';
    else if (!typeNew) why = 'Existing customer';
    else if (!interest) why = 'No clear purchase intent';
    else if (value < PERF_CFG.MIN_ORDER_VALUE) why = value > 0 ? 'Value under ' + PERF_CFG.MIN_ORDER_VALUE : 'No order value recorded';
    else if (!ym) why = 'No date';
    let qualified = !why;
    if (qualified) {                                                        // 1 company per purchasing need = 1 lead
      const key = company.toLowerCase().replace(/\s+/g, ' ') + '|' + perfPick_(r, C.cat).toLowerCase();
      if (seen[key]) { qualified = false; why = 'Duplicate (same company and need)'; } else seen[key] = true;
    }
    if (!qualified) perfCount_(reasons, why);
    if (/^(คุณ|นาย|นาง|นางสาว|mr\.?|mrs\.?|ms\.?|k\.)/i.test(company) && !/บริษัท|หจก|บจก|ร้าน|โรงแรม|โรงพยาบาล|โรงงาน|co\.|ltd|inc/i.test(company)) review++;

    if (ym) {
      const b = bucket(ym); b.total++;
      b.bySource[src || 'Other'] = (b.bySource[src || 'Other'] || 0) + 1;
      if (qualified) { b.qualified++; b.qualifiedBySource[src] = (b.qualifiedBySource[src] || 0) + 1; }
    }
    if (src && ym && ym.slice(0, 4) === String(year)) perfCount_(sources, src);

    // Sales pipeline stage (New -> Contacted -> Qualified -> Quotation -> Won / Lost)
    const st = status.toLowerCase();
    let stage;
    if (/won|closed won|สำเร็จ|ได้งาน/.test(st)) stage = 'Won';
    else if (/lost|cancel|ยกเลิก|ไม่ผ่าน/.test(st)) stage = 'Lost';
    else if (/ใบเสนอราคา|quotation|quote|เสนอราคา/i.test(details)) stage = 'Quotation';
    else if (qualified) stage = 'Qualified';
    else if (d1 || details.trim()) stage = 'Contacted';
    else stage = 'New';
    stages[stage]++;
    perfCount_(statusCount, status || '(blank)');
    const owner = perfPick_(r, C.owner) || '(no owner)';
    const o = owners[owner] || (owners[owner] = { name: owner, open: 0, won: 0, lost: 0, openValue: 0, wonValue: 0, needsFollow: 0 });
    if (stage === 'Won') { o.won++; o.wonValue += value; wonCount++; wonValue += value; }
    else if (stage === 'Lost') { o.lost++; lostCount++; }
    else { o.open++; o.openValue += value; openValue += value; }

    // follow-up: an open lead whose last contact was more than 7 days ago (or never)
    if (stage !== 'Won' && stage !== 'Lost') {
      const last = perfDate_(perfPick_(r, C.d3)) || perfDate_(perfPick_(r, C.d2)) || d1;
      const idle = last ? perfDays_(last, today) : null;
      if (idle === null || idle > 7) { needsFollow++; o.needsFollow = (o.needsFollow || 0) + 1; }
    }
  });

  // monthly series for the requested year (12 months) + the baseline year before it
  const series = [];
  for (let m = 1; m <= 12; m++) {
    const ym = year + '-' + ('0' + m).slice(-2), b = months[ym] || { ym: ym, total: 0, qualified: 0, bySource: {}, qualifiedBySource: {} };
    const spend = PERF_CFG.MARKETING_SPEND[ym] || 0;
    series.push({ ym: ym, total: b.total, qualified: b.qualified, bySource: b.bySource, spend: spend,
      cpl: spend > 0 && b.qualified > 0 ? Math.round(spend / b.qualified) : null });
  }
  const curYear = Number(today.slice(0, 4));
  const upTo = year < curYear ? year + '-12' : year === curYear ? thisYm : '';
  const elapsed = upTo ? series.filter(function (s) { return s.ym <= upTo; }) : [];          // months that have started
  const notStarted = !elapsed.length;                                                         // e.g. 2027 while it is still December 2026
  const curRow = elapsed[elapsed.length - 1] || series[0];
  const ytdQualified = elapsed.reduce(function (a, s) { return a + s.qualified; }, 0);
  const ytdSpend = elapsed.reduce(function (a, s) { return a + s.spend; }, 0);

  // department KPIs
  const kpi = {};
  kpi.notStarted = notStarted;
  kpi.leads = { value: curRow.qualified, month: curRow.ym, score: notStarted ? null : scoreLeads_(curRow.qualified), target: '70–84 / month', avgMonthly: elapsed.length ? Math.round(ytdQualified / elapsed.length * 10) / 10 : 0, ytd: ytdQualified };
  const cplMonth = curRow.cpl, cplYtd = ytdSpend > 0 && ytdQualified > 0 ? Math.round(ytdSpend / ytdQualified) : null;
  kpi.cpl = { value: cplMonth, ytd: cplYtd, score: cplMonth == null || notStarted ? null : scoreCpl_(cplMonth), target: '251–300 THB', spend: curRow.spend, ytdSpend: ytdSpend,
    note: cplMonth == null ? (curRow.spend > 0 ? 'N/A: no qualified lead this month' : 'N/A: marketing spend not entered (PERF_CFG.MARKETING_SPEND)') : '' };
  const ds = PERF_CFG.DOMESTIC_SALES, growth = ds.prev > 0 ? Math.round((ds.curr - ds.prev) / ds.prev * 1000) / 10 : null;
  kpi.growth = { value: growth, score: growth == null ? null : scoreGrowth_(growth), target: '40–69.9%', note: growth == null ? 'N/A: Odoo own-brand domestic sales not entered (PERF_CFG.DOMESTIC_SALES)' : '' };
  const sku = PERF_CFG.SKU, skuPct = sku.total > 0 ? Math.round(sku.complete / sku.total * 1000) / 10 : null;
  kpi.assets = { value: skuPct, score: skuPct == null ? null : scoreAssets_(skuPct, PERF_CFG.SKU_COMPLETE_ON, year), target: '100% by Dec', note: skuPct == null ? 'N/A: SKU Master List not entered (PERF_CFG.SKU)' : '' };
  let wSum = 0, wScore = 0;
  ['leads', 'cpl', 'growth', 'assets'].forEach(function (k) { if (kpi[k].score != null) { wSum += PERF_CFG.WEIGHTS[k]; wScore += PERF_CFG.WEIGHTS[k] * kpi[k].score; } });
  kpi.weighted = { score: wSum ? Math.round(wScore / wSum * 100) / 100 : null, coverage: wSum, weights: PERF_CFG.WEIGHTS };

  // exhibition + communication log (sales side)
  let exhibition = null, comm = null;
  try {
    const E = perfTable_(PERF_CFG.LEADS_SHEET_ID, PERF_CFG.EXHIBITION_TAB), eh = E.head, eC = perfCol_(eh, ['company / shop name', 'company name']), eX = perfCol_(eh, ['exhibition']), eF = perfCol_(eh, ['(1st)']);
    const by = {}; let n = 0, f = 0;
    E.rows.forEach(function (r) { if (!perfPick_(r, eC)) return; n++; perfCount_(by, perfPick_(r, eX) || '(unnamed)'); if (perfPick_(r, eF)) f++; });
    exhibition = { total: n, followedUp: f, byExhibition: by };
  } catch (_) {}
  try {
    const L = perfTable_(PERF_CFG.LEADS_SHEET_ID, PERF_CFG.COMMLOG_TAB), lh = L.head, lS = perfCol_(lh, ['status']), lT = perfCol_(lh, ['type']), lA = perfCol_(lh, ['company name']);
    const byS = {}, byT = {}; let n = 0;
    L.rows.forEach(function (r) { if (!perfPick_(r, lA)) return; n++; perfCount_(byS, perfPick_(r, lS) || '(blank)'); perfCount_(byT, perfPick_(r, lT) || '(blank)'); });
    comm = { total: n, byStatus: byS, byType: byT };
  } catch (_) {}

  const out = {
    year: year, asOf: new Date().toISOString(), totalLeads: total,
    marketing: {
      series: series, sources: sources, reasons: reasons, dataAccuracy: { completePct: total ? Math.round(complete / total * 1000) / 10 : null, target: 95, missing: missing, needsReview: review },
      notCounted: total - Object.keys(months).reduce(function (a, k) { return a + months[k].qualified; }, 0)
    },
    sales: { stages: stages, statuses: statusCount, owners: Object.keys(owners).map(function (k) { return owners[k]; }).sort(function (a, b) { return b.open - a.open; }),
      openValue: openValue, wonValue: wonValue, won: wonCount, lost: lostCount, winRate: wonCount + lostCount ? Math.round(wonCount / (wonCount + lostCount) * 1000) / 10 : null,
      needsFollowUp: needsFollow, exhibition: exhibition, commLog: comm },
    kpi: kpi
  };
  return out;
}

/* ---------- Facebook lead ads + e-mail automation (from the Email Automation file) ---------- */
function fbReport_() {
  const id = PERF_CFG.EMAIL_SHEET_ID, today = perfToday_();
  const out = { asOf: new Date().toISOString(), facebook: null, email: null, errors: [] };
  try {
    const M = perfTable_(id, 'Meta Sources'), h = M.head;
    const cId = perfCol_(h, ['leadid']), cAt = perfCol_(h, ['createdat']), cRes = perfCol_(h, ['result']), cCamp = perfCol_(h, ['campaignname']), cSet = perfCol_(h, ['adsetname']),
          cAd = perfCol_(h, ['adname']), cForm = perfCol_(h, ['formname']), cPhone = perfCol_(h, ['phone']), cMail = perfCol_(h, ['email']), cProv = perfCol_(h, ['province']), cPlat = perfCol_(h, ['platform']);
    const seen = {}, byCamp = {}, byAd = {}, byForm = {}, byRes = {}, byProv = {}, byPlat = {}, daily = {};
    let total = 0, today1 = 0, d7 = 0, d30 = 0, withPhone = 0, withMail = 0, last = '';
    M.rows.forEach(function (r) {
      const lid = perfPick_(r, cId) || perfPick_(r, cAt) + '|' + perfPick_(r, cPhone);
      if (!lid || seen[lid]) return; seen[lid] = true; total++;
      const d = perfDate_(perfPick_(r, cAt));
      if (d) { const age = perfDays_(d, today); if (age === 0) today1++; if (age >= 0 && age < 7) d7++; if (age >= 0 && age < 30) { d30++; daily[d] = (daily[d] || 0) + 1; } if (d > last) last = d; }
      if (perfPick_(r, cPhone)) withPhone++; if (perfPick_(r, cMail)) withMail++;
      perfCount_(byCamp, perfPick_(r, cCamp) || '(no campaign)'); perfCount_(byAd, perfPick_(r, cAd) || '(no ad)'); perfCount_(byForm, perfPick_(r, cForm) || '(no form)');
      perfCount_(byRes, perfPick_(r, cRes) || '(blank)'); perfCount_(byProv, perfPick_(r, cProv) || '(unknown)'); perfCount_(byPlat, perfPick_(r, cPlat) || '(unknown)');
    });
    const top = function (o, n) { return Object.keys(o).map(function (k) { return { name: k, count: o[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, n); };
    const days = []; for (let i = 29; i >= 0; i--) { const dd = new Date(Date.parse(today + 'T00:00:00Z') - i * 86400000).toISOString().slice(0, 10); days.push({ d: dd, n: daily[dd] || 0 }); }
    out.facebook = { total: total, today: today1, last7: d7, last30: d30, withPhone: withPhone, withEmail: withMail, lastLeadDate: last, campaigns: top(byCamp, 8), ads: top(byAd, 8), forms: top(byForm, 5), results: byRes, provinces: top(byProv, 8), platforms: byPlat, days: days };
  } catch (err) { out.errors.push('Meta Sources: ' + String(err && err.message || err)); }
  try {                                                                       // "Leads Clean" = the cleaned Facebook leads (the real Facebook lead list)
    const L = perfTable_(id, 'Leads Clean'), h = L.head;
    const cId = perfCol_(h, ['lead id', 'leadid']), cName = perfCol_(h, ['name']), cAt = perfCol_(h, ['lead date', 'created at', 'createdat', 'date']),
          cBiz = perfCol_(h, ['business type']), cTim = perfCol_(h, ['timing']), cRole = perfCol_(h, ['buying role']), cVol = perfCol_(h, ['monthly volume']), cSt = perfCol_(h, ['status']),
          cCamp = perfCol_(h, ['campaign']), cAd = perfCol_(h, ['ad']), cForm = perfCol_(h, ['form']), cProv = perfCol_(h, ['province']);
    const byBiz = {}, byStatus = {}, byCamp = {}, byAd = {}, byForm = {}, byProv = {}, byMonth = {}, daily = {}, seen = {};
    let n = 0, hot = 0, today1 = 0, d7 = 0, d30 = 0, last = '', undated = 0;
    L.rows.forEach(function (r) {
      const lid = perfPick_(r, cId), nm = perfPick_(r, cName);
      if (!lid && !nm) return;
      if (lid) { if (seen[lid]) return; seen[lid] = true; }                  // the same Facebook lead imported twice counts once
      n++;
      const d = perfDate_(perfPick_(r, cAt));
      if (d) {
        byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + 1;
        const age = perfDays_(d, today); if (age === 0) today1++; if (age >= 0 && age < 7) d7++; if (age >= 0 && age < 30) { d30++; daily[d] = (daily[d] || 0) + 1; } if (d > last) last = d;
      } else undated++;
      perfCount_(byBiz, perfPick_(r, cBiz) || '(unknown)'); perfCount_(byStatus, perfPick_(r, cSt) || '(blank)');
      perfCount_(byCamp, perfPick_(r, cCamp) || '(no campaign)'); perfCount_(byAd, perfPick_(r, cAd) || '(no ad)'); perfCount_(byForm, perfPick_(r, cForm) || '(no form)'); perfCount_(byProv, perfPick_(r, cProv) || '(unknown)');
      const t = perfPick_(r, cTim), role = perfPick_(r, cRole), vol = perfPick_(r, cVol);
      if (/within|1m|ทันที|เร็ว|this month|ภายใน|asap|ด่วน/i.test(t) || (/decider|purchas|owner|ผู้ตัดสินใจ|จัดซื้อ|เจ้าของ/i.test(role) && vol)) hot++;
    });
    const top = function (o, k) { return Object.keys(o).map(function (x) { return { name: x, count: o[x] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, k); };
    const days = []; for (let i = 29; i >= 0; i--) { const dd = new Date(Date.parse(today + 'T00:00:00Z') - i * 86400000).toISOString().slice(0, 10); days.push({ d: dd, n: daily[dd] || 0 }); }
    out.cleanLeads = { total: n, today: today1, last7: d7, last30: d30, lastLeadDate: last, undated: undated, hot: hot, rejected: out.facebook ? Math.max(0, out.facebook.total - n) : null,
      byBusiness: top(byBiz, 8), byStatus: byStatus, campaigns: top(byCamp, 8), ads: top(byAd, 8), forms: top(byForm, 5), provinces: top(byProv, 8), byMonth: byMonth, days: days };
  } catch (err) { out.errors.push('Leads Clean: ' + String(err && err.message || err)); }
  try {
    const email = { mode: '', templates: [], sent: 0, clicks: 0, lineClicks: 0, replies: 0, unsubscribes: 0, bounces: 0, sendLog7d: 0, suppressed: 0, errors7d: 0, stages: {}, approval: {} };
    try { const S = perfTable_(id, 'Settings'); S.rows.forEach(function (r) { if (/^mode$/i.test(String(r[0]).trim())) email.mode = String(r[1]).trim(); }); } catch (_) {}
    const D = perfTable_(id, 'Dashboard'), h = D.head, cS = perfCol_(h, ['section']), cK = perfCol_(h, ['key']), cSent = perfCol_(h, ['sent']), cCl = perfCol_(h, ['clicks']), cLn = perfCol_(h, ['line clicks']),
          cRe = perfCol_(h, ['replies']), cUn = perfCol_(h, ['unsubscribes']), cBo = perfCol_(h, ['bounces']);
    D.rows.forEach(function (r) {
      if (!/^template$/i.test(perfPick_(r, cS))) return;
      const o = { key: perfPick_(r, cK), sent: perfNum_(perfPick_(r, cSent)), clicks: perfNum_(perfPick_(r, cCl)), lineClicks: perfNum_(perfPick_(r, cLn)), replies: perfNum_(perfPick_(r, cRe)), unsubscribes: perfNum_(perfPick_(r, cUn)), bounces: perfNum_(perfPick_(r, cBo)) };
      email.templates.push(o); email.sent += o.sent; email.clicks += o.clicks; email.lineClicks += o.lineClicks; email.replies += o.replies; email.unsubscribes += o.unsubscribes; email.bounces += o.bounces;
    });
    email.templates.sort(function (a, b) { return b.sent - a.sent; }); email.templates = email.templates.slice(0, 8);
    email.clickRate = email.sent ? Math.round(email.clicks / email.sent * 1000) / 10 : null; email.replyRate = email.sent ? Math.round(email.replies / email.sent * 1000) / 10 : null;
    try { const SL = perfTable_(id, 'Send Log'), sc = perfCol_(SL.head, ['sentat']); SL.rows.forEach(function (r) { const d = perfDate_(perfPick_(r, sc)); if (d && perfDays_(d, today) >= 0 && perfDays_(d, today) < 7) email.sendLog7d++; }); } catch (_) {}
    try { email.suppressed = perfTable_(id, 'Suppression').rows.filter(function (r) { return String(r[0]).trim(); }).length; } catch (_) {}
    try { const ER = perfTable_(id, 'Errors'); ER.rows.forEach(function (r) { const d = perfDate_(String(r[0])); if (d && perfDays_(d, today) >= 0 && perfDays_(d, today) < 7) email.errors7d++; }); } catch (_) {}
    try {
      const CT = perfTable_(id, 'Contacts'), cStage = perfCol_(CT.head, ['leadstage']), cApp = perfCol_(CT.head, ['approvalstate']);
      CT.rows.forEach(function (r) { if (!String(r[0]).trim()) return; perfCount_(email.stages, perfPick_(r, cStage) || '(blank)'); perfCount_(email.approval, perfPick_(r, cApp) || '(blank)'); });
    } catch (_) {}
    out.email = email;
  } catch (err) { out.errors.push('Email automation: ' + String(err && err.message || err)); }
  return out;
}

/* ---------- E-commerce campaign tracker + pipeline (Hybrid Lite tracker) ---------- */
function ecomReport_() {
  const id = PERF_CFG.ECOM_SHEET_ID, today = perfToday_();
  const isDone = function (s) { return /^(done|approved|complete|completed|ready|published|scheduled|live)/i.test(String(s).trim()); };
  const out = { asOf: new Date().toISOString(), errors: [] };
  let promos = [], assets = [], schedule = [];
  try {
    const P = perfTable_(id, 'Promotions'), h = P.head, cI = perfCol_(h, ['campaign id']), cCh = perfCol_(h, ['channel']), cN = perfCol_(h, ['campaign']), cS = perfCol_(h, ['start']), cE = perfCol_(h, ['end']), cOf = perfCol_(h, ['offer']), cAp = perfCol_(h, ['approval status']), cPr = perfCol_(h, ['proposed price (thb)']), cRole = perfCol_(h, ['offer role']);
    P.rows.forEach(function (r) { if (perfPick_(r, cI)) promos.push({ id: perfPick_(r, cI), channel: perfPick_(r, cCh), name: perfPick_(r, cN), start: perfDate_(perfPick_(r, cS)), end: perfDate_(perfPick_(r, cE)), offer: perfPick_(r, cOf), price: perfNum_(perfPick_(r, cPr)), role: perfPick_(r, cRole), approval: perfPick_(r, cAp) }); });
  } catch (err) { out.errors.push('Promotions: ' + String(err && err.message || err)); }
  try {
    const A = perfTable_(id, 'Assets'), h = A.head, cI = perfCol_(h, ['asset id']), cN = perfCol_(h, ['asset']), cR = perfCol_(h, ['ready by']), cB = perfCol_(h, ['brief status']), cC = perfCol_(h, ['copy status']), cQ = perfCol_(h, ['qa status']);
    A.rows.forEach(function (r) {
      const ids = perfPick_(r, cI); if (!ids) return;
      const ready = (perfPick_(r, cR).match(/\d{4}-\d{2}-\d{2}/g) || []).sort().pop() || '';
      const o = { id: ids, name: perfPick_(r, cN), readyBy: ready, brief: perfPick_(r, cB), copy: perfPick_(r, cC), qa: perfPick_(r, cQ) };
      o.complete = isDone(o.brief) && isDone(o.copy) && isDone(o.qa);
      o.overdue = !o.complete && !!ready && ready < today;
      assets.push(o);
    });
  } catch (err) { out.errors.push('Assets: ' + String(err && err.message || err)); }
  try {
    const S = perfTable_(id, 'Content Schedule'), h = S.head, cD = perfCol_(h, ['publish date']), cN = perfCol_(h, ['content']), cCa = perfCol_(h, ['campaign id']), cAs = perfCol_(h, ['asset id']), cSt = perfCol_(h, ['status']);
    S.rows.forEach(function (r) { if (perfPick_(r, cN)) schedule.push({ date: perfDate_(perfPick_(r, cD)), content: perfPick_(r, cN), campaign: perfPick_(r, cCa), assets: perfPick_(r, cAs).split(/[,;/]/).map(function (x) { return x.trim(); }).filter(Boolean), status: perfPick_(r, cSt) }); });
  } catch (err) { out.errors.push('Content Schedule: ' + String(err && err.message || err)); }

  // pipeline per campaign: Plan -> Assets -> QA -> Ready -> Live -> Ended
  const byCamp = {};
  promos.forEach(function (p) { const c = byCamp[p.id] || (byCamp[p.id] = { id: p.id, name: p.name, channels: {}, start: p.start, end: p.end, offers: 0, approvals: {}, assets: {}, posts: 0, postsDone: 0 }); c.channels[p.channel] = 1; c.offers++; perfCount_(c.approvals, p.approval || '(blank)'); });
  schedule.forEach(function (s) { const c = byCamp[s.campaign]; if (!c) return; c.posts++; if (s.date && s.date <= today) c.postsDone++; s.assets.forEach(function (a) { c.assets[a] = 1; }); });
  const assetById = {}; assets.forEach(function (a) { a.id.split(/[\/,]/).forEach(function (k) { assetById[k.trim()] = a; }); assetById[a.id] = a; });
  const campaigns = Object.keys(byCamp).map(function (k) {
    const c = byCamp[k], ids = Object.keys(c.assets), list = ids.map(function (a) { return assetById[a]; }).filter(Boolean);
    const briefed = list.filter(function (a) { return isDone(a.brief) && isDone(a.copy); }).length, qa = list.filter(function (a) { return a.complete; }).length;
    let stage = 'Plan';
    if (c.end && today > c.end) stage = 'Ended';
    else if (c.start && today >= c.start) stage = 'Live';
    else if (list.length && qa === list.length) stage = 'Ready';
    else if (list.length && briefed === list.length) stage = 'QA';
    else if (briefed > 0) stage = 'Assets';
    return { id: c.id, name: c.name, channels: Object.keys(c.channels), start: c.start, end: c.end, offers: c.offers, approvals: c.approvals, stage: stage, assets: { total: ids.length, found: list.length, copyReady: briefed, qaDone: qa },
      posts: { total: c.posts, published: c.postsDone }, daysToStart: c.start ? perfDays_(today, c.start) : null };
  }).sort(function (a, b) { return String(a.start).localeCompare(String(b.start)); });
  out.campaigns = campaigns;
  out.stages = {}; campaigns.forEach(function (c) { perfCount_(out.stages, c.stage); });
  out.assets = { total: assets.length, complete: assets.filter(function (a) { return a.complete; }).length, overdue: assets.filter(function (a) { return a.overdue; }).length,
    list: assets.map(function (a) { return { id: a.id, name: a.name, readyBy: a.readyBy, brief: a.brief, copy: a.copy, qa: a.qa, overdue: a.overdue, complete: a.complete }; }) };
  out.content = { total: schedule.length, published: schedule.filter(function (s) { return s.date && s.date <= today; }).length,
    next: schedule.filter(function (s) { return s.date >= today; }).sort(function (a, b) { return a.date.localeCompare(b.date); }).slice(0, 5).map(function (s) { return { date: s.date, content: s.content, campaign: s.campaign }; }) };
  try {
    const Mi = perfTable_(id, 'Milestones'), h = Mi.head, cD = perfCol_(h, ['deadline']), cN = perfCol_(h, ['deliverable']), cO = perfCol_(h, ['owner']), cS = perfCol_(h, ['status']);
    const list = []; Mi.rows.forEach(function (r) { if (perfPick_(r, cN)) { const d = perfDate_(perfPick_(r, cD)), st = perfPick_(r, cS); list.push({ deadline: d, what: perfPick_(r, cN), owner: perfPick_(r, cO), status: st, done: isDone(st), overdue: !isDone(st) && !!d && d < today }); } });
    out.milestones = { total: list.length, done: list.filter(function (m) { return m.done; }).length, overdue: list.filter(function (m) { return m.overdue; }).length, list: list.filter(function (m) { return !m.done; }).sort(function (a, b) { return a.deadline.localeCompare(b.deadline); }).slice(0, 8) };
  } catch (err) { out.errors.push('Milestones: ' + String(err && err.message || err)); }
  try {
    const Q = perfTable_(id, 'QA Checklist'), h = Q.head, cCheck = perfCol_(h, ['check']);
    const cols = h.map(function (x, i) { return i; }).filter(function (i) { return i !== cCheck && /^(11\.11|payday|12\.12|reorder|year-end)/i.test(h[i]); });
    const per = cols.map(function (i) { let t = 0, ok = 0; Q.rows.forEach(function (r) { if (!perfPick_(r, cCheck)) return; t++; if (/^true$/i.test(String(r[i]).trim())) ok++; }); return { name: Q.head[i], total: t, passed: ok }; });
    out.qa = { campaigns: per };
  } catch (err) { out.errors.push('QA Checklist: ' + String(err && err.message || err)); }
  try {
    const Pf = perfTable_(id, 'Performance'), h = Pf.head, cCh = perfCol_(h, ['channel']), cPe = perfCol_(h, ['period']), cPid = perfCol_(h, ['product id']), cV = perfCol_(h, ['views']), cCl = perfCol_(h, ['clicks']), cO = perfCol_(h, ['orders']), cSa = perfCol_(h, ['sales (thb)']), cSrc = perfCol_(h, ['source']);
    const rows = [], notes = []; let tv = 0, tc = 0, to = 0, ts = 0;
    Pf.rows.forEach(function (r) {
      const ch = perfPick_(r, cCh), pe = perfPick_(r, cPe);
      if (/^(shopee|tiktok)/i.test(ch) && perfPick_(r, cPid)) {
        const readable = function (x) { return /^\d/.test(x) || /^[\d,.]+$/.test(x); };
        const v = perfPick_(r, cV), c = perfPick_(r, cCl);
        const o = { channel: ch, period: pe, product: perfPick_(r, cPid), views: readable(v) ? perfNum_(v) : null, clicks: readable(c) ? perfNum_(c) : null, orders: perfNum_(perfPick_(r, cO)), sales: perfNum_(perfPick_(r, cSa)), source: perfPick_(r, cSrc) };
        o.ctr = o.views ? Math.round(o.clicks / o.views * 1000) / 10 : null; o.convert = o.clicks ? Math.round(o.orders / o.clicks * 1000) / 10 : null;
        rows.push(o); if (o.views != null) tv += o.views; if (o.clicks != null) tc += o.clicks; to += o.orders; ts += o.sales;
      } else if (ch && pe && !/^(channel|how it is going)/i.test(ch) && !perfPick_(r, cPid)) notes.push({ topic: ch, text: pe });
    });
    out.performance = { rows: rows, totals: { views: tv, clicks: tc, orders: to, sales: ts }, notes: notes };
  } catch (err) { out.errors.push('Performance: ' + String(err && err.message || err)); }
  return out;
}

/* ---------- Live Shopee rows (same layout as the published CSV tabs, but read directly: no publish delay) ---------- */
function shopeeFeed_() {
  const ss = SpreadsheetApp.openById(PERF_CFG.SHOPEE_SHEET_ID), out = {};
  Object.keys(PERF_CFG.SHOPEE_GIDS).forEach(function (k) {
    const sh = ss.getSheets().filter(function (s) { return s.getSheetId() === PERF_CFG.SHOPEE_GIDS[k]; })[0];
    if (!sh) throw new Error('Shopee tab ' + k + ' (gid ' + PERF_CFG.SHOPEE_GIDS[k] + ') not found');
    out[k] = sh.getDataRange().getDisplayValues();
  });
  return out;
}

/** doGet entry for the feeds above (aggregates only). */
function perfAction_(action, p) {
  const year = /^\d{4}$/.test(String(p.year || '')) ? Number(p.year) : Number(perfToday_().slice(0, 4));
  if (action === 'leads') {
    return perfCached_('leads:' + year, 30, function () { return leadsReport_(year); });
  }
  if (action === 'fbleads') return perfCached_('fbleads', 30, fbReport_);
  if (action === 'ecom') return perfCached_('ecom', 30, ecomReport_);
  if (action === 'shopee') return perfCached_('shopee', 30, shopeeFeed_);
  return null;
}


/* ================= Access control: Google sign-in, marketing list only =================
   The dashboard sends the visitor's Google ID token with every data request (?idToken=...).
   The script checks it with Google, then checks the e-mail against the allow list kept in Script Properties
   (never in the code, because this file is in a public repository). Visitors who are not on the list get nothing
   except the Request form, which stays public (it posts to doPost, not to these feeds).
   Until setAccess() has been run nothing changes: the feeds stay open, and ?action=health shows a failed check. */
const ACCESS_PROTECTED = { tasks: 1, designer: 1, calendar: 1, leads: 1, fbleads: 1, ecom: 1, shopee: 1, drive: 1, driveindex: 1 };

/** Run once from the Apps Script editor. Paste your values below IN THE EDITOR ONLY, and do not commit them. */
function setAccess() {
  const CLIENT_ID = '';        // the OAuth "Web application" client ID from Google Cloud, ends with .apps.googleusercontent.com
  const EMAILS = [];           // e.g. ['name@yourcompany.com', ...] the marketing team members
  const ids = String(CLIENT_ID).trim(), list = EMAILS.map(function (x) { return String(x).trim().toLowerCase(); }).filter(Boolean);
  if (!/\.apps\.googleusercontent\.com$/.test(ids)) throw new Error('Paste the OAuth client ID into CLIENT_ID first');
  if (!list.length) throw new Error('Paste at least one e-mail into EMAILS first');
  PropertiesService.getScriptProperties().setProperties({ GOOGLE_CLIENT_ID: ids, ACCESS_EMAILS: list.join(',') });
  Logger.log('Access control ON: ' + list.length + ' people can see the data. Everyone else sees only the Request form.');
}
/** Turns access control off again (the feeds become public). */
function clearAccess() {
  const p = PropertiesService.getScriptProperties(); p.deleteProperty('GOOGLE_CLIENT_ID'); p.deleteProperty('ACCESS_EMAILS');
  Logger.log('Access control OFF.');
}
function accessConfig_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('GOOGLE_CLIENT_ID'), list = p.getProperty('ACCESS_EMAILS');
  if (!id || !list) return null;
  const emails = String(list).toLowerCase().split(/[\s,;]+/).filter(Boolean);
  return emails.length ? { clientId: id, emails: emails } : null;
}
/** Returns the verified, lower-cased e-mail of a Google ID token, or '' when it is missing, forged, expired or issued for another app. */
function verifyIdToken_(token, cfg) {
  token = String(token || '').trim();
  if (!token || token.length > 4096) return '';
  const cacheKey = 'idt:' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  const cache = CacheService.getScriptCache(), hit = cache.get(cacheKey);
  if (hit) { try { const h = JSON.parse(hit); if (h.exp * 1000 > Date.now() + 5000) return h.email; } catch (_) {} }
  let j;
  try {
    const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return '';
    j = JSON.parse(res.getContentText());
  } catch (_) { return ''; }
  const exp = Number(j.exp) || 0, okIss = j.iss === 'accounts.google.com' || j.iss === 'https://accounts.google.com';
  if (j.aud !== cfg.clientId || !okIss || String(j.email_verified) !== 'true' || !j.email || exp * 1000 <= Date.now() + 5000) return '';
  const email = String(j.email).toLowerCase();
  cache.put(cacheKey, JSON.stringify({ email: email, exp: exp }), Math.max(60, Math.min(600, exp - Math.floor(Date.now() / 1000))));
  return email;
}
function accessCheck_(e, action) {
  const cfg = accessConfig_();
  if (!cfg || !ACCESS_PROTECTED[action]) return { ok: true };
  const email = verifyIdToken_(e && e.parameter && e.parameter.idToken, cfg);
  if (!email) return { ok: false, code: 'AUTH', error: 'Sign in with your Google account' };
  if (cfg.emails.indexOf(email) < 0) return { ok: false, code: 'FORBIDDEN', error: 'This account is not on the marketing access list' };
  return { ok: true, email: email };
}
/* ================= Design drive: weekly storage numbers and table of contents =================
   An office PC scans the Design share once a week (drive-sync/Sync-DesignDrive.ps1) and posts the result here.
   The small summary goes into Script Properties; the full folder and file list (gzip + base64) goes into one
   file in the deployer's Google Drive. Both are served only to signed-in people on the marketing list. */
function setupDriveSync() {
  const p = PropertiesService.getScriptProperties();
  let key = p.getProperty('DRIVE_SYNC_KEY');
  if (!key) { key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); p.setProperty('DRIVE_SYNC_KEY', key); }
  DriveApp.getRootFolder();                                                   // asks for Google Drive permission now, not during the first upload
  Logger.log('Design drive sync is ready. Put this key in config.json on the office PC (keep it private, never commit it):\n' + key);
}
function driveIndexFile_() {
  const id = PropertiesService.getScriptProperties().getProperty('DRIVE_INDEX_FILE_ID');
  if (!id) return null;
  try { const file = DriveApp.getFileById(id); return file.isTrashed() ? null : file; } catch (_) { return null; }
}
// Allow a little office-PC clock skew, but never mark a corrupt or future-dated scan healthy.
function driveScanAgeDays_(scannedAt) {
  const age = Date.now() - Date.parse(scannedAt);
  if (!Number.isFinite(age) || age < -600000) throw new Error('invalid scan timestamp - check the office PC clock');
  return Math.max(0, Math.floor(age / 86400000));
}
function driveSync_(raw) {
  let body;
  try { body = JSON.parse(raw); } catch (_) { return { ok: false, error: 'Upload is not valid JSON' }; }
  const p = PropertiesService.getScriptProperties(), key = p.getProperty('DRIVE_SYNC_KEY');
  if (!key) return { ok: false, error: 'Sync is not set up - run setupDriveSync() in the script' };
  if (String(body.key || '') !== key) return { ok: false, error: 'Wrong sync key - copy it again from the setupDriveSync log' };
  const s = body.summary;
  if (!s || typeof s !== 'object' || !s.scannedAt || !(s.diskTotal > 0) || !(s.files >= 0)) return { ok: false, error: 'Missing or incomplete summary' };
  try { driveScanAgeDays_(s.scannedAt); } catch (err) { return { ok: false, error: err.message }; }
  if (typeof body.index !== 'string' || body.index.length < 20 || !/^[A-Za-z0-9+/=]+$/.test(body.index)) return { ok: false, error: 'Missing or bad index' };
  // New file first, then drop the old one: a failed upload never leaves the dashboard without a list. createFile has no 10 MB setContent limit.
  const old = driveIndexFile_();
  const f = DriveApp.createFile(Utilities.newBlob(body.index, MimeType.PLAIN_TEXT, 'design-drive-index.b64'));
  p.setProperties({ DRIVE_INDEX_FILE_ID: f.getId(), DRIVE_SUMMARY: JSON.stringify(s) });
  if (old) { try { old.setTrashed(true); } catch (_) {} }
  return { ok: true, scannedAt: s.scannedAt, indexBytes: body.index.length };
}
function driveSummary_() {
  const s = PropertiesService.getScriptProperties().getProperty('DRIVE_SUMMARY');
  return s ? JSON.parse(s) : null;
}
function driveIndex_() {
  if (!accessConfig_()) return { ok: false, code: 'NOGATE', error: 'Turn on access control (setAccess) before the file list can be shown' };
  const s = driveSummary_(), f = driveIndexFile_();
  if (!s || !f) return { ok: false, code: 'NOSCAN', error: 'No scan uploaded yet' };
  return { ok: true, scannedAt: s.scannedAt, data: f.getBlob().getDataAsString() };
}

/** Tells the dashboard whether the signed-in visitor may see the data. Returns only the visitor's own e-mail. */
function whoami_(e) {
  const cfg = accessConfig_();
  if (!cfg) return { ok: true, configured: false, allowed: false };
  const email = verifyIdToken_(e && e.parameter && e.parameter.idToken, cfg), allowed = !!email && cfg.emails.indexOf(email) >= 0;
  return { ok: true, configured: true, allowed: allowed, email: allowed ? email : '' };
}

/* ================= Optional AI assistant: GPT and Claude =================
   Credentials and models live only in Script Properties. The assistant has no tools,
   never reads Sheets/Drive/Calendar, and never forwards dashboard data automatically.
   Only authenticated, explicitly authorised AI users can make a billable request. */
const AI_PROVIDER_SETTINGS = {
  gpt: { key: 'OPENAI_API_KEY', model: 'OPENAI_MODEL' },
  claude: { key: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL' }
};
const AI_MAX_MESSAGES = 12, AI_MAX_INPUT_CHARS = 16000, AI_MAX_MESSAGE_CHARS = 6000, AI_MAX_OUTPUT = 1000;
function aiError_(code, error) { return { ok: false, code: code, error: error }; }
function aiAccess_(token) {
  const cfg = accessConfig_();
  if (!cfg) return aiError_('AI_DISABLED', 'AI assistant is not enabled by the administrator.');
  const email = verifyIdToken_(token, cfg);
  if (!email) return aiError_('AUTH', 'Sign in with your Google account.');
  if (cfg.emails.indexOf(email) < 0) return aiError_('FORBIDDEN', 'This account is not on the marketing access list.');
  const p = PropertiesService.getScriptProperties();
  if (String(p.getProperty('AI_ENABLED')).toLowerCase() !== 'true') return aiError_('AI_DISABLED', 'AI assistant is not enabled by the administrator.');
  // Separate opt-in allow list prevents accidental spending by everyone with dashboard access.
  const allowed = String(p.getProperty('AI_ALLOWED_EMAILS') || '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (allowed.indexOf(email) < 0) return aiError_('AI_FORBIDDEN', 'This account is not authorised to use the AI assistant.');
  return { ok: true, email: email, props: p };
}
function aiProvider_(provider, props) {
  if (!Object.prototype.hasOwnProperty.call(AI_PROVIDER_SETTINGS, provider)) return null;
  const s = AI_PROVIDER_SETTINGS[provider];
  const key = String(props.getProperty(s.key) || '').trim();
  const model = String(props.getProperty(s.model) || '').trim();
  return { key: key, model: model, configured: !!key && !!model };
}
function aiConfig_(token) {
  const gate = aiAccess_(token);
  if (!gate.ok) return gate;
  const providers = {};
  Object.keys(AI_PROVIDER_SETTINGS).forEach(function (name) {
    const c = aiProvider_(name, gate.props);
    providers[name] = { configured: c.configured, model: c.model };
  });
  return { ok: true, providers: providers, maxMessageChars: AI_MAX_MESSAGE_CHARS };
}
function aiMessages_(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > AI_MAX_MESSAGES) return null;
  let chars = 0;
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const m = value[i], role = i % 2 === 0 ? 'user' : 'assistant';
    if (!m || m.role !== role || typeof m.content !== 'string') return null;
    const content = m.content.trim();
    if (!content || content.length > AI_MAX_MESSAGE_CHARS) return null;
    chars += content.length;
    if (chars > AI_MAX_INPUT_CHARS) return null;
    out.push({ role: role, content: content });
  }
  return out.length % 2 === 1 ? out : null;
}
function aiLimit_(props, key, def, max) {
  const raw = Number(props.getProperty(key));
  return Number.isInteger(raw) && raw > 0 ? Math.min(raw, max) : def;
}
function aiReserve_(email, props) {
  // Atomic, persistent daily allowance; no lock is held during the network call.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return aiError_('AI_BUSY', 'AI assistant is busy. Try again later.');
  try {
    const day = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
    let state = { day: day, total: 0, users: {} };
    const old = props.getProperty('AI_RATE_STATE');
    if (old) {
      const parsed = JSON.parse(old);
      if (parsed.day === day) state = parsed;
    }
    const uid = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email, Utilities.Charset.UTF_8)
      .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
    const dailyLimit = aiLimit_(props, 'AI_DAILY_LIMIT', 30, 200);
    const userLimit = aiLimit_(props, 'AI_USER_DAILY_LIMIT', 10, 100);
    const n = Number(state.users[uid] || 0);
    if (state.total >= dailyLimit || n >= userLimit) return aiError_('AI_LIMIT', 'The daily AI request allowance is used up. Try tomorrow.');
    state.total++;
    state.users[uid] = n + 1;
    props.setProperty('AI_RATE_STATE', JSON.stringify(state));
    return { ok: true };
  } catch (_) {
    return aiError_('AI_BUSY', 'The AI request allowance could not be checked. Try again later.');
  } finally {
    lock.releaseLock();
  }
}
function aiChat_(body) {
  const gate = aiAccess_(body && body.idToken);
  if (!gate.ok) return gate;
  const provider = body.provider;
  const cfg = aiProvider_(provider, gate.props);
  if (!cfg || !cfg.configured) return aiError_('AI_NOT_CONFIGURED', 'Selected model is not configured yet.');
  const messages = aiMessages_(body.messages);
  if (!messages) return aiError_('AI_INPUT', 'Chat is empty or too long. Start a new chat or shorten the message.');
  const allowance = aiReserve_(gate.email, gate.props);
  if (!allowance.ok) return allowance;
  const system = 'You are a marketing work assistant for Bags and Gloves. Be practical and concise, respond in the language of the user, and distinguish supplied facts from assumptions. You do not have live access to the dashboard, company files, accounts, or actions. Never claim to have read or changed them. Do not request credentials, personal data or confidential information. No tools are available.';
  let url, headers, payload;
  if (provider === 'gpt') {
    url = 'https://api.openai.com/v1/responses';
    headers = { Authorization: 'Bearer ' + cfg.key };
    payload = { model: cfg.model, instructions: system, input: messages, max_output_tokens: AI_MAX_OUTPUT, store: false };
  } else {
    url = 'https://api.anthropic.com/v1/messages';
    headers = { 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' };
    payload = { model: cfg.model, system: system, messages: messages, max_tokens: AI_MAX_OUTPUT };
  }
  try {
    const response = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', headers: headers,
      payload: JSON.stringify(payload), muteHttpExceptions: true, followRedirects: false });
    const status = response.getResponseCode();
    if (status < 200 || status >= 300) {
      // Never include the provider's raw error, headers, key or input in the browser response or logs.
      if (status === 401 || status === 403) return aiError_('AI_KEY', 'Provider rejected the credentials or access. Ask the administrator to check the API account.');
      if (status === 429 || status === 402) return aiError_('AI_PROVIDER_LIMIT', 'Provider limit or API credit issue. Check the provider account.');
      if (status === 400 || status === 404) return aiError_('AI_MODEL', 'The provider could not use this model or request. Ask the administrator to check the model ID.');
      return aiError_('AI_UPSTREAM', 'The provider is unavailable. Try again later.');
    }
    const j = JSON.parse(response.getContentText());
    let parts = [];
    if (provider === 'gpt') {
      (Array.isArray(j.output) ? j.output : []).forEach(function (item) {
        if (item.type !== 'message') return;
        (Array.isArray(item.content) ? item.content : []).forEach(function (part) {
          if (part.type === 'output_text' && typeof part.text === 'string') parts.push(part.text);
          if (part.type === 'refusal' && typeof part.refusal === 'string') parts.push(part.refusal);
        });
      });
    } else {
      (Array.isArray(j.content) ? j.content : []).forEach(function (part) {
        if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
      });
    }
    const text = parts.join('\n').trim();
    if (!text) return aiError_('AI_EMPTY', 'The provider returned no text. Try a shorter request or another model.');
    return { ok: true, provider: provider, model: cfg.model, text: text.slice(0, AI_MAX_MESSAGE_CHARS),
      truncated: text.length > AI_MAX_MESSAGE_CHARS || (provider === 'gpt' ? j.status === 'incomplete' : j.stop_reason === 'max_tokens') };
  } catch (_) {
    return aiError_('AI_UPSTREAM', 'The provider did not return a usable response. Try again later.');
  }
}
