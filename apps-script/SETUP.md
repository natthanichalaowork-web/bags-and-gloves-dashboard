# Request Desk — one-time setup (about 10 minutes)

The dashboard is a static page, so it cannot send email or write to your Google Sheet by itself.
This small Google Apps Script does that. It runs under your Google account and uses the same
Tasks sheet the dashboard already reads.

1. Open the **Tasks Google Sheet** → **Extensions → Apps Script**.
2. Delete the sample code, paste in all of `Code.gs` from this folder.
3. At the top, replace every `REPLACE_WITH_…` with a real email address:
   - `MANAGER_EMAIL` — the marketing manager (always CC'd)
   - `PEOPLE.nat / prateap / creator` — the people requests can be assigned to
   - `marketing@bagglove.com` is already CC'd on every request (`ALWAYS_CC`)
   - Everyone in `PEOPLE` is also BCC'd (`BCC_WHOLE_TEAM: true`); set it to `false` to copy only the manager and marketing@
4. Select the function **`setup`** → **Run**. Approve the permissions (Sheets + sending email).
   It adds the missing columns (Type, Requested by, Hours, Affects, Request ID) to the Tasks tab
   and creates a private **Requests** tab that keeps every full request.
5. Select **`testEmail`** → **Run** to confirm email works (it mails the manager only).
6. **Deploy → New deployment → Web app**: *Execute as* **Me**, *Who has access* **Anyone**. Copy the Web app URL.
7. In `index.html`, paste that URL into `SETTINGS.apiUrl` and commit. (Or send it to Claude to do.)

## Calendar (added later)
Each request also creates an all-day event on its deadline in the assignee's Google Calendar (they are invited as a
guest, so it shows on their calendar without a second email). To switch it on for an existing setup:
1. Paste the new `Code.gs` over the old one (keep your email addresses).
2. Run **`setup`** again and approve the new **Google Calendar** permission. It also adds a "Calendar" column to the Requests tab.
3. **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.** The web app URL stays the same.
Set `ADD_TO_CALENDAR: false` to turn it off. The Content Creator role uses the shared marketing@ inbox, which may not
have a calendar; if so the event is skipped for them and the Requests tab shows the reason.

## Notes
- **Live updates:** with `apiUrl` set, the dashboard checks for changes every 15 seconds (while the tab is
  open and visible). Edits in the Tasks sheet and new requests appear without reloading.
  Without it, the dashboard shows no data.
- **Emails** are sent from the Google account that deployed the script (limit ~100/day on a free
  Gmail account, ~1,500 on Google Workspace). Replies go straight to the requester.
- **Requester confirmation:** requesters get a short confirmation email. Set
  `CONFIRM_TO_REQUESTER: false` to turn it off.
- **Privacy:** the dashboard feed only returns the task columns that were already public.
  Requester email/phone and request details stay in the private **Requests** tab and the emails.
- **Anyone can submit:** the web app must be open to anyone so people outside the department can use the
  form. Protection: hidden spam trap, input validation, and 10 requests/hour per email address.
- **Changing the code later:** Deploy → *Manage deployments* → edit → *New version*. The URL stays the same.
- To change who handles which request type, or lead times, edit `REQUEST_TYPES` in `index.html`.

## Designer Automation ⇄ Tasks sync (added later)
`syncFromDesigner` keeps the Tasks tab in step with the Designer Automation sheet (Communication Calendar tab):
- **Adds** every designer task published on/after 20 Sep 2026 that is not cancelled and not in Tasks yet (project, assignee, due = Design_Due, priority, publish date, Designer ID). Notes start with `Designer sheet ·`.
- **Updates** those rows when the designer sheet changes: status, due date, assignee, title, publish date.
- **Rows you linked by hand** (you typed a Designer ID on a row such as "Marketing: finalise internal newsletter") only get their **Status** updated — your wording is kept.
- A linked task cancelled in the designer sheet gets `CANCELLED ·` in Notes and disappears from the dashboard. Cancelled tasks are never added.
- The dashboard no longer shows a designer task twice: a task already in the Tasks tab (same Designer ID) replaces the direct designer feed copy.

Setup (once):
1. Paste the new `Code.gs` over the old one (keep your email addresses) and run **`setup`** — it adds **Designer ID** and **Publish date** columns to the Tasks tab.
2. Run **`syncFromDesigner`** and approve the permission to read the designer sheet. The first run adds the whole backlog (about 140 rows) in one go.
3. Run **`installDesignerSync`** once so it repeats every 15 minutes.
4. **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**, so the web app also exposes the two new columns to the dashboard.

Status mapping: Briefed → To do · In Design → In progress · Draft Submitted / Revision / Deadline Change Requested → Review ·
Approved / Scheduled / Published → Done. The sync overwrites those fields on rows it manages, so change designer tasks in the designer sheet, not in Tasks.

## Live calendar (added later)
The dashboard Calendar tab reads natthanicha@bagglove.com through the same web app (`?action=calendar`), refreshed every 5 minutes.
1. Paste the new `Code.gs` over the old one (keep your email addresses). Calendar permission was already granted by `setup`; if Google asks again, approve it.
2. **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy** (the web app URL stays the same).
3. Open `https://script.google.com/macros/s/…/exec?action=calendar` once — you should see `{"ok":true,"events":[…]}`.

What is shared: only events whose **title** matches a rule in `CAL_RULES` (e.g. `[LINE]…`, `POST…`, `PREP…`, `[ADS]…`, `Marketing…` meetings) — title, date, time, category and the first names of invited team members. Descriptions, locations, guest emails and every other event stay private. To show a new kind of event, add a title pattern to `CAL_RULES`; to use another calendar, change `CALENDAR_ID`.
Until the new version is deployed the dashboard keeps showing its saved copy of the calendar.

## Change a task's status from the dashboard (added later)
Click any task on the dashboard → a panel opens with **To do / In progress / Review / Done** buttons. The status changes on screen immediately and is saved to the sheet.
1. Paste the new `Code.gs` over the old one (keep your email addresses) and redeploy: **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**.
2. **Project settings (gear) → Script properties → Add script property**: name `EDIT_PASSCODE`, value = a passcode for the team (letters and numbers, not your Google password). Without it editing stays switched off.
3. Give the passcode to the team. The dashboard asks once per device and remembers it (the panel has a "Forget passcode" link).

How it saves: tasks that come from the Designer Automation sheet (they have a Designer ID) are written to the **designer sheet** (To do → Briefed, In progress → In Design, Review → Draft Submitted, Done → Approved) and to the Tasks row; all other tasks are written to their Tasks row (found by Request ID, else by exact name). After 10 wrong passcodes the endpoint locks for 10 minutes.
To change the passcode, edit the script property; devices with the old one are asked again.

## Safety features (script version 2026-11-03)
After pasting the new `Code.gs`: run **`setup`**, then **`selfTest`** (View → Logs / Execution log). It prints a ✔/✘ checklist: Tasks columns, `EDIT_PASSCODE`, designer sheet access, sync trigger, calendar access, email quota, email addresses. Fix every ✘, then redeploy (**Deploy → Manage deployments → ✏️ → New version**).
`…/exec?action=health` shows the same checklist as ✔/✘ only (no details) and the deployed version — handy to confirm the redeploy worked.

What protects your data:
- **Backups**: before the sync writes, it copies the Tasks tab to a tab named `Backup yyyy-MM-dd` (once a day, newest 7 kept). To undo a bad sync, copy values back from the latest backup.
- **Sync log** tab: every sync run (added / updated / OK, PARTIAL or ERROR). **Audit log** tab: every status change made from the dashboard (time, device, task, from → to, where).
- **Failure email**: if the sync fails, the script owner gets one email a day with the reason.
- **Empty-sheet guard**: if the designer tab looks empty or lost its columns, the sync stops without touching Tasks.
- **No formulas**: everything the script writes (sync, requests, status) is stored as plain text, so a cell starting with `=` can never run.
- **Locking**: sync, requests and status changes never write at the same moment; if busy they wait or report "Busy, try again".
- **Time budget**: a sync run stops after 4 minutes and the next run (every 15 min) carries on.
- **Passcode lockout**: 10 wrong tries per device (60 overall) in 10 minutes, so one stranger cannot lock the team out.
- **Email quota**: a request still lands on the dashboard if the daily email quota is used up; the Requests tab shows "FAILED: quota".
- `removeDesignerSync` switches the automatic sync off; `installDesignerSync` switches it back on.

## Changing a status now updates every sheet (version 2026-11-05)
- Saving a status writes **both** the Tasks tab and the Designer Automation sheet whenever the task exists in both: matched by Designer ID, or — for a task without one — by an exact match of its name with a designer "Content" (only if that match is unique; the Audit log says "matched by name").
- The dashboard now reads the designer sheet through the script (`?action=designer`) instead of Google's cached CSV export, so a status you just saved is already there on the next refresh.
- A status you just saved stays on screen for up to 10 minutes or until the sheets show it, so a slow copy of a sheet can never flip it back.
- **The health link belongs to the script, not the dashboard**: open `https://script.google.com/macros/s/…/exec?action=health` (your web app URL ending in `/exec`), not the github.io address. Add `?action=designer` to the same URL to see the live designer rows.
- After pasting the new `Code.gs`: **Deploy → Manage deployments → ✏️ → New version → Deploy**.

## Edits typed in a sheet reach the other sheet immediately (version 2026-11-05b)
Before: a status you typed in the **Tasks** sheet for a task that is also in the Designer sheet was undone by the next sync (the designer sheet wins), and a status changed in the **Designer** sheet reached the Tasks sheet only every 15 minutes.
Now, after pasting the new `Code.gs`:
1. Run **`installEditSync`** once and approve the permissions (it adds two edit triggers: one on the Tasks sheet, one on the Designer sheet).
2. Deploy a new version (**Deploy → Manage deployments → ✏️ → New version → Deploy**).
3. Run **`selfTest`** — the new line "Edit sync installed" should show ✔; `?action=health` on the script URL now says version `2026-11-05b`.

What happens: typing a status (To do / In progress / Review / Done) in the Tasks sheet writes the matching designer status (Briefed / In Design / Draft Submitted / Approved) at once, matched by Designer ID or, if there is none, by a unique exact name; changing the Status in the Designer sheet updates the linked Tasks row at once. Cancelled designer tasks are never touched, unknown text is ignored, and every copy is recorded in the Audit log (device "sheet edit").
Limits: Google only fires these triggers for edits typed by a person, not for changes another script makes (e.g. the Google Chat bot) — the 15-minute sync still catches those, and the dashboard shows the designer sheet's status straight away. `removeEditSync` switches it off.

## More stages: Blocked, Postponed, Cancelled (version 2026-11-06)
Real work does not only go To do → Done. Click a task and, under **"Something changed? Mark it as"**, choose:
- **Blocked** — waiting on someone or something (reason required). Kept on the **Tasks** sheet only; the designer sheet has no such status, and the 15-minute sync leaves "Blocked" alone until the designer sheet says Approved/Published.
- **Postponed** — moved to a new date (reason + new date required). The Tasks row gets the new due date. For a designer task the designer sheet's own **deadline-change** columns are filled (`Status = Deadline Change Requested`, `Requested_Design_Due`, `Deadline_Request_Reason`, `Deadline_Request_Status = Pending`, `By = Dashboard`, `At`), so your designer can approve or reject it in their usual flow.
- **Cancelled** — dropped (reason required). Written to the Tasks row and to the designer sheet (`Cancelled`). A cancelled designer task cannot be moved back from the dashboard — change it in the designer sheet.
The reason is kept in a new Tasks column **Status note** (added by `setup` or the next sync) and shown on the card and in the panel. Blocked/Postponed/Cancelled show in a **"Blocked · Postponed · Cancelled"** section under the Task board (cancelled tasks do not count as open, overdue or in progress percentages).
Typing the same words in the Tasks sheet works too (`Blocked`, `On hold`, `Postponed`, `Cancelled`): Cancelled is copied to the designer sheet; Blocked and Postponed stay in the Tasks sheet (Postponed needs a date, so use the dashboard for designer tasks). A designer task whose status becomes `Deadline Change Requested` shows as **Postponed**.
To update: paste the new `Code.gs`, run `setup`, then **Deploy → Manage deployments → ✏️ → New version → Deploy**.

## Every stage + email notifications (version 2026-11-07)
**Stages** (click a task): *To do · In progress · Review · Done*, then **Along the way**: *Needs rework · Waiting approval · Ready*, and **Paused or closed**: *Blocked · Waiting for info · On hold · Postponed · Cancelled*. A short reason is required for Needs rework, Blocked, Waiting for info, On hold, Postponed (also a new date) and Cancelled; it is optional for Waiting approval and Ready. Reasons are kept in the **Status note** column and shown on the card.
Designer sheet mapping: To do ↔ Briefed · In progress ↔ In Design · Review ↔ Draft Submitted · **Needs rework ↔ Revision** · Done ↔ Approved/Published · **Postponed ↔ Deadline Change Requested** · **Cancelled ↔ Cancelled**. *Waiting approval, Ready, Blocked, Waiting for info, On hold* exist only on the Tasks sheet; the 15-minute sync leaves them alone until the designer sheet says Approved/Published/Cancelled.

**Emails.** When a task moves to one of these statuses the script emails the people who need to know (the assignee is **To**; the manager and `ALWAYS_CC` are **CC**; *Waiting approval* goes **To the manager**, CC the assignee):
Needs rework · Waiting approval · Ready · Done · Blocked · Waiting for info · On hold · Postponed · Cancelled.
Routine moves (To do / In progress / Review) are not emailed. Change the list in `CONFIG.NOTIFY_STATUSES`, or switch everything off with `NOTIFY_ON_STATUS: false`. The panel has an **"Email the team about this change"** tick box (remembered per device) and says who was emailed. Statuses typed directly in the Tasks sheet (up to 3 rows at a time, never on a big paste) are emailed too. Duplicate emails for the same task and status within 2 minutes are skipped, and a full daily email quota never blocks the status change.
The assignee name in the Tasks row must match a person in `CONFIG.PEOPLE` (e.g. `Prateap`, `Natthanicha`, `Content Creator`); otherwise the email goes to the manager.
Also fixed: "You can't set the number format of cells in a typed column" — typed (dropdown/table) columns are now written without a number format.
To update: paste the new `Code.gs`, run `setup` then `selfTest` (new line "Status emails"), then **Deploy → Manage deployments → ✏️ → New version → Deploy**.

## Saves are checked, and every sheet is updated (version 2026-11-10)
After you change a status on the dashboard the script now:
1. writes it to the **Tasks** row and, when the task exists there, to the **Designer** sheet (as before), and also to the private **Requests** log for tasks that came from the request form (new columns *Status* and *Status updated*, added automatically);
2. **reads the cells back** and tells the dashboard exactly what the sheets now hold — the panel shows "Saved in: Tasks sheet, row 12 · Designer sheet, row 41 · Requests log, row 5". If a sheet still shows the old value the panel says so, and the `Sync log` tab gets a line "WRITE NOT VISIBLE …";
3. the dashboard looks again 25 seconds later; if a bot or another script has put the old status back it warns you ("the sheets changed back").
Also: a task is now found by name even when the project name sent by the dashboard differs (for example the Thai translation), and `setup` widens the Tasks **Status dropdown** to every status the dashboard uses (if your table refuses a rule it tells you in the log; then add the values to the dropdown by hand: To do, In progress, Review, Needs rework, Waiting approval, Ready, Done, Blocked, Waiting for info, On hold, Postponed, Cancelled).
To update: paste the new `Code.gs`, run `setup` (look at the log line about the dropdown), then **Deploy → Manage deployments → ✏️ → New version → Deploy**.

## "This operation is not allowed on cells in typed columns" (version 2026-11-10b)
Your Tasks (or Designer) sheet is a Google **Table**: its columns have *types* (dropdown, date, number…). A dropdown column only accepts the values in its own list, so a status the list does not contain — **Needs rework, Waiting approval, Ready, Blocked, Waiting for info, On hold, Postponed, Cancelled** — is refused when the script writes it. (`setup` widens the sheet's data-validation rule, but a table column's *type* has its own list.)
What the script does now:
- Every write that touches a typed column explains itself: *"The 'Status' column of the 'Tasks' sheet is a typed column … refused 'Needs rework'. Click that column's header → Column type → Dropdown and add this value"* — it shows in the dashboard panel and the `Sync log`, instead of Google's bare message.
- `setup` prints one line per step (✔/✘) so you can see which step fails.
- **`testTasksStatusColumn`** writes each status into the last Tasks row for a moment, puts the original value back, and lists the statuses the column **refuses**. **`testDesignerStatusColumn`** does the same for the Designer sheet.
To fix: run `testTasksStatusColumn`, then in the Tasks sheet click the **Status** column header → **Column type** → **Dropdown** → add every refused value (the 12 statuses are: To do, In progress, Review, Needs rework, Waiting approval, Ready, Done, Blocked, Waiting for info, On hold, Postponed, Cancelled). Run the test again until it prints ✔. If the Designer test refuses `Cancelled`, `Revision` or `Deadline Change Requested`, add those to the Designer Status dropdown too.

## If you see "This operation is not allowed on cells in typed columns"

The Tasks / Designer sheet columns are Table "typed" columns and the script is not allowed to write into them.
1. Paste the latest `Code.gs`, run `setup`, then run `testTasksStatusColumn` and `diagnoseTypedColumns`.
2. The log says which columns the script CAN / CANNOT write. For each CANNOT column: click the column header → **Column type → Plain text** (or *Dropdown* containing all 12 statuses), or right-click the table → **Convert to range**.
3. Run `diagnoseTypedColumns` again until everything says CAN write.

## More designer tabs (2027 etc.)

The script and the dashboard read every tab listed in `CONFIG.DESIGNER_TABS` (default `['Communication Calendar', '2027']`) of the Designer Automation sheet. The tabs need the same columns. When you create a new tab (for example `2028`), add its name to `DESIGNER_TABS` in `Code.gs` and to `designerExtraTabs` in `index.html`, then redeploy.

## KPI scorecard, lead tracking, Facebook, e-commerce and live Shopee (script `2026-12-16b`)

The dashboard's **Scorecard** tab reads four feeds from the web app. They return totals only: no names, phones, e-mails or companies.

| Feed | Source sheet | Shows |
|---|---|---|
| `?action=leads&year=2027` | Lead file | 2027 KPI scores, marketing tracking (qualified leads, sources, reasons, data accuracy), sales tracking (pipeline, win rate, follow-ups, exhibition, communication log) |
| `?action=fbleads` | Email automation file | Facebook leads (today, 7 and 30 days, campaigns, ads), cleaned/hot leads, e-mail stats |
| `?action=ecom` | E-commerce tracker | Campaign pipeline Plan→Assets→QA→Ready→Live→Ended, assets, milestones, content, Shopee/TikTok performance |
| `?action=shopee` | Shopee database | Live daily/ads/cash tabs |

**Setup**
1. Paste the whole `Code.gs`, save, then **Deploy → Manage deployments → ✏️ Edit → New version → Deploy**.
2. The account that deploys the script must be able to open the Lead file, the Email automation file, the E-commerce tracker and the Shopee database. Open `?action=health`: the four new checks must be ✔.
3. Numbers no sheet provides (marketing spend, own-brand sales, SKU totals) are entered **privately**, not in this public file. In the Apps Script editor open `setPerfInputs`, type the numbers into `INPUTS` **in the editor only** (do not commit them), run it once, and the scorecard picks them up within 30 seconds (no redeploy). They are stored in the Script property `PERF_INPUTS`:
   - `MARKETING_SPEND` — `{ '2027-01': 21000, ... }` (baht per month; needed for CPL)
   - `DOMESTIC_SALES` — `{ prev: <2026 own-brand sales>, curr: <2027 so far> }` (from Odoo, excluding OEM)
   - `SKU` — `{ total: <SKUs>, complete: <SKUs with all 4 assets> }` (and `SKU_COMPLETE_ON` for the completion date)
   Until these are entered the matching KPI shows **N/A with the reason**, not zero. Without them 65% of the weighted score (cost per lead 25%, own-brand growth 20%, SKU assets 20%) stays N/A. Run `setPerfInputs` again to change a number; leave a value empty to go back to "no data".

**Scoring and years.** The monthly score (qualified leads, cost per lead) is based on the last **complete** month, never the month in progress: in January nothing is scored yet, and in February the score is January's. The month in progress is shown as "so far". Pipeline stages, "why leads were not counted", owners and follow-ups cover only the year picked at the top of the Scorecard (a lead belongs to the year of its first contact; a lead with no date shows under the current year).

**How leads are counted (KPI 2027):** B2B, clear purchase intent, value ≥ 5,000 THB, a marketing source (LINE OA, Website, Facebook, Google Ads, LinkedIn, Exhibition, activity), new customer, one lead per company and need. A lead whose "Ref. by" matches a marketing source counts as a marketing lead even when Sales typed it into the sheet; "Found by Sales" applies only when no marketing source is recognised. B2C, old customers and general inquiries are listed under "Why leads were not counted".

**Real-time limits:** the dashboard polls every 60 s and the script caches each feed for 30 s. Facebook leads are only as fresh as the importer that fills the "Meta Sources" tab. Meta ad spend is not read automatically; enter it with `setPerfInputs` (`MARKETING_SPEND`).

**Lead sources (the "Ref. by" column).** Recognised: LINE OA (also `@handle`), Website, Facebook/Instagram, Google Ads, LinkedIn, Exhibition, Email ("Mail"), Marketing activity ("MKT") and "Marketing (logged by Sales)" for a sales person's name typed instead of a channel (Lit, K.xxx, Chompoo...). `Select...` counts as blank. To add a new channel or a new sales person's name, edit the `SOURCES` list in `PERF_CFG` and redeploy.

**Facebook leads.** The "Leads Clean" tab of the Email automation file is the Facebook lead list. The Scorecard's Facebook numbers (today, 7 and 30 days, total, campaigns, ads, hot leads) come from it, de-duplicated by Lead ID. The raw "Meta Sources" tab is shown only as "received from Meta". Only leads logged in the Lead file are scored for the KPI.

## Marketing-only access (Google sign-in) — script `2026-12-17a`

Marketing team members sign in with their Google account and see the whole dashboard. Everyone else sees **only the Request work form**. The check is done by the script, so it holds even if someone calls the web app URL directly.

**1. Create the Google sign-in client (once, about 5 minutes, free)**
1. Open <https://console.cloud.google.com/> with a company Google account, create a project (e.g. "Marketing Hub").
2. **APIs & Services → OAuth consent screen**: choose **Internal** if the company uses Google Workspace (only company accounts can sign in), fill in the app name, save.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
4. Under **Authorized JavaScript origins** add `https://natthanichalaowork-web.github.io` (no path, no trailing slash). Leave redirect URIs empty. Create.
5. Copy the **Client ID** (ends with `.apps.googleusercontent.com`). It is not a secret.

**2. Tell the script who is allowed (in the Apps Script editor only, do not commit these values)**
1. Paste the latest `Code.gs`, then in `setAccess()` fill `CLIENT_ID` and `EMAILS`, save, and run `setAccess`. The values are stored in Script Properties.
2. **Deploy → Manage deployments → ✏️ Edit → New version → Deploy**.
3. `?action=health` should now show "Access control" ✔. From this moment the data feeds refuse anyone who is not signed in and on the list.

**3. Turn the gate on in the page**
Set `googleClientId` in `SETTINGS` (top of `index.html`) to the same Client ID and publish. Until you do, the page does not ask for sign-in.

**4. Close the other doors (important)**
The page never reads a published CSV any more. Old published links still work for anyone who has them, so also close them:
- Tasks sheet, Shopee database, Lead summary: **File → Share → Publish to web → Stop publishing**.
- Every sheet the script reads (Tasks, designer, lead, email, e-commerce, Shopee) and every linked document: set **General access** to **Restricted**. The account that deploys the script must keep access, because the script reads the sheets as that account.
- Never paste figures, tasks, events or document links into `index.html`: the repository and the page source are public. Use the private content file below.

**Changing the list later:** edit `EMAILS` in `setAccess()` and run it again (no redeploy needed). `clearAccess()` turns the gate off in the script.

## Design drive tab (weekly scan of the Design share)

The **Design drive** tab and the storage cards on the Overview come from an office PC that scans the Design
share every week (see `drive-sync/README.md`). To turn it on:

1. Paste the new `Code.gs`, run **`setupDriveSync`** and allow Google Drive access. Copy the key from the log
   into `config.json` on the office PC (never into this repository).
2. **Deploy → Manage deployments → ✏️ → New version → Deploy.**

The scan is stored in one file, `design-drive-index.b64`, in the deploying account's Google Drive, and is served only
to signed-in people on the marketing list (`?action=drive` and `?action=driveindex`). The file list is never served
while access control is off.

## Private dashboard content (script `2026-12-25a`)

The saved figures (Meta, September leads and content, early Shopee months), project status, dates, goals and briefs, Drive links and key
dates are no longer in the public page. They live in one JSON file in Google Drive and are served only to signed-in people on the
marketing list (`?action=hub`).

1. Upload the private JSON file to the Google Drive of the account that deploys the script. Keep it **Restricted**. Never commit it here.
2. Copy its link. In Apps Script open **Project settings → Script properties → Add script property**: name `HUB_FILE`, value = the link.
3. Paste the latest `Code.gs`, then **Deploy → Manage deployments → ✏️ → New version → Deploy**.
4. Run `selfTest`: "Private dashboard content (HUB_FILE)" must show ✔.

To change a figure or a project later, edit the JSON and use **Manage versions → Upload new version** on the same Drive file: the link stays the same.
Shape: `{ asOf, links: {}, projects: { "<project id>": { status, start, due, approver, goal, briefUrl } }, feed: [], milestones: [["yyyy-mm-dd", "text"]], perf: { shopeeMonthly, shopeeAds, augCash, meta, leads, content }, th: { "English": "Thai" } }`.
Without the file the dashboard still works; those sections say they are not set up yet.

## Free slots on the public request form (script `2026-12-25a`)

`?action=availability` needs no sign-in. It returns, per person, only the number of open tasks and one date, never a task name, and is cached for 60 seconds.
The rules match the dashboard's own Team availability; `SLOT_HORIZON_DAYS` in `Code.gs` must stay equal to `slotHorizonDays` in `index.html`.
Until this version is deployed the form simply does not state a workload.
