# Dashboard handoff — 28 December 2026 (2027 projects)

Branch: `claude/projects-2027`, based on `main` (b425e17). Not merged.

## What changed
- `index.html`: 13 new project entries in `PROJECTS` (names, channel, owner only): the 2027 Master Plan, four Q1 plans (B2B leads, lead data, sales tools, campaign plan), Q2, Q3 and Q4, and five running workstreams (Facebook ads 2027, LINE OA 2027, Shopee storefront 2027, Woon's Lens 2027, special days and holiday notices 2027). Thai names and channels added to `TH`.
- Planning-only projects have `kind: "internal"` and are left out of the public request form's "related project" list. The five workstreams stay on it.
- Status, dates, goals, approvers and brief links are **not** in the repository. They are in a separate private file that the owner uploads to Drive (see below).
- Tests: `tests/projects-2027.test.cjs` (6 tests, synthetic data). Four fail on the previous page and pass here.

## Owner steps
1. Replace the private JSON on Drive with the new `dashboard-private-content-2027.json` (same file, edited in place, or upload and update the `HUB_FILE` property). It keeps every earlier entry and adds the 13 projects, their Thai strings and four 2027 milestones.
2. Keep that file Restricted. Never commit it (`.gitignore` covers `dashboard-private-content*.json`).
3. Merge this branch. The 2026 projects stay listed as "Past end date".

## Tests run
- `node --test tests/*.test.cjs`: 52 passed. Syntax check of the page script, `git diff --check`.
- Headless Chromium with mocked feeds and a faked date of 28 December 2026: 24 project cards, the 13 new ones as Planning or In progress, the request form lists no planning-only project, no page errors. Real Google sign-in and live sheets not exercised.

## Open
- Task rows in the Tasks sheet still name the 2026 projects; set the Project column to the new names for 2027 work.
- Q2 to Q4 entries come from the master plan only. Detailed dates need their own briefs.
- The Facebook ads round dates beyond January to March differ between draft versions of the ad calendar deck, so only January (4 Jan), February (1 Feb) and the March opening are used in the plan text.

---

# Dashboard handoff — 25 December 2026 (third branch: before January)

Branch: `claude/before-january`, based on `claude/medium-fixes` (84fcbc8), which is based on `claude/sign-in-and-high-fixes`. Not merged, not deployed. **This branch changes `apps-script/Code.gs` (script version still `2026-12-25a`; deploy it as a new version) and `index.html`.**

## What changed
- **Calendar tags (Code.gs `CAL_RULES`).** `[JAN]`…`[DEC]` (and full month names), and the shopping days `1.1`…`12.12`, are e-commerce events; before, only `[SEP]`–`[DEC]` were, so January–August events were hidden. A month name must end at a word boundary, so `[MARKETING]`, `[MAYBE]` or `[DECK]` are not month tags (`[DECK]` was wrongly matched before).
- **KPI year (Code.gs `leadsReport_`).** Pipeline stages, owners, win/loss, follow-ups, "why leads were not counted" and `notCounted` now cover only the chosen year (the year of a lead's first contact; a lead with no date counts in the current year). `totalLeads` and the data-accuracy block still describe the whole file.
- **Scoring (Code.gs).** The monthly lead score and cost per lead use the last complete month, not the month in progress (which started every month at 1 out of 5). New fields: `kpi.leads.scoredMonth/scoredValue`, `kpi.cpl.month`; the average per month covers complete months. In the first month of a year nothing is scored.
- **Scorecard inputs (Code.gs `perfInputs_`, `setPerfInputs`).** Marketing spend, own-brand sales and SKU totals are read from the private Script property `PERF_INPUTS`, not typed into the public file. Until entered those KPIs stay N/A (65% of the weight). **Owner action: run `setPerfInputs` with the real numbers.**
- **Projects (index.html).** A project that is not Done and whose end date has passed shows as "Past end date" and is not counted as active (Overview shows "N past their end date"); ended projects sort last and have their own status filter. All 11 current projects ended by 30 October; **2027 projects still have to be added to the private dashboard content** (data, not code).
- **Shopee months carry a year (index.html).** Saved months are numbered back from the last one (`withYears`); the live sheet is merged by year-month, not month name. When the data spans two years the chart, tables and labels read "Jan ’26", "Jan ’27".
- **Lead KPI cards.** The card shows the last complete month against the target and "N so far in <month>"; when no month is complete yet it says it is scored when the month ends. The Scorecard tab says which month the score comes from.
- Tests: `tests/_gs-harness.cjs` (runs `Code.gs` in a VM against a stand-in for the Google services) and `tests/before-january.test.cjs` (12 tests). `tests/medium-fixes.test.cjs` updated for the new lead card.

## Tests run
- `node --test tests/*.test.cjs`: 46 passed. The 12 new tests fail on the previous branch's `index.html` and `Code.gs` and pass here. Syntax check of the page script, `Code.gs` and the test files; `git diff --check`.
- Headless Chromium with mocked feeds and a faked date of 15 January 2027: projects, Shopee chart with years, same-days comparison. Real Apps Script, Google sign-in and the live sheets were not exercised.

## Release order
1. Release `claude/sign-in-and-high-fixes`, then `claude/medium-fixes` (steps below), then this branch.
2. After this one: paste `Code.gs`, deploy a new version, open `?action=health`, run `setPerfInputs`, check the Scorecard for 2026 and 2027.

## Still open
- Low items: date rollover after midnight, phone menu and header, duplicate overview KPI scorecard, zero shown in red, form error wording and Thai, "Task board" wording on the request form, design-drive buttons.
- Status changes on a task whose name repeats are still refused by the script (it finds rows by name).
- The Lead, Email-automation and E-commerce sheet IDs are still in `PERF_CFG` in this public file; keep those sheets Restricted.

---

## Previous branch: Medium fixes (`claude/medium-fixes`)

Branch: `claude/medium-fixes`, based on `claude/sign-in-and-high-fixes` (d3538e3). Not merged, not deployed. It changes the page only; `apps-script/Code.gs` is untouched, so it needs no new Apps Script deployment.

## What changed (Medium items from the 25 December audit)
- **Live lead numbers.** `loadLeadsLive()` reads the same `leads` feed the Scorecard uses (current year, every 60 s, signed-in marketing accounts only). Overview shows "Qualified leads · <month>" with the year-to-date count and the database total; the KPI card shows the month against the department target; "Leads past follow-up SLA" is measured against open leads. If the feed fails, the saved September figures stay and are still labelled "snapshot". Saved figures arriving later never overwrite live ones; sign-out clears them.
- **Shopee like for like.** A month still in progress is flagged (`partial`, `thru` = last day with data) and compared with the same days of the month before (`shopeeCompare()`), labelled "first N days"; the chart marks it with `*`. If the earlier month has no daily rows, only complete months are compared. A finished month is compared with the whole month before, as before.
- **"Waiting review"** opens the board filtered to review and waiting-approval tasks (new filter value `review`, also a quick-filter chip and a select option).
- **Person in My day** now filters the Task board at once (`setWho` redraws the board), not only after "Open in Task board".
- **Duplicate task names.** Each task gets its own key (`t.key`: designer id, request id, else project|title|assignee, with `#2`, `#3` for repeats), so each card opens its own task. Status changes on a task with a repeated name are still refused by the script ("More than one task has this name; change it in the sheet") because the script finds rows by name; giving the script a row number would fix that but needs a new deployment.
- `tests/_harness.cjs` (shared browser stand-in, moved out of `access-privacy.test.cjs` unchanged) and `tests/medium-fixes.test.cjs` (10 tests). New Thai strings added to `TH`.

## Tests run
- `node --test tests/*.test.cjs`: 34 passed (24 existing + 10 new). The 10 new tests fail on the previous branch's `index.html` and pass here. Syntax check of the page script and test files, `git diff --check`.
- Headless Chromium with mocked feeds, signed in, English and Thai: duplicate tasks open separately, "Waiting review", person filter, Overview/Performance/KPI cards. The live web app and real Google sign-in were not exercised.

## Still open
- Release order and steps are in the section below (branch `claude/sign-in-and-high-fixes`); this branch should be merged after it, or rebased on `main` once that is merged.
- Low items: date rollover after midnight, 2027 projects and calendar tags ([JAN]–[AUG]), scorecard empty weights, monthly lead score, KPI year filters, Shopee chart month years, phone menu and header, duplicate overview KPI scorecard, zero shown in red, form error wording and Thai, "Task board" wording on the request form, design-drive buttons.

---

## Previous branch: sign-in and High fixes

Branch: `claude/sign-in-and-high-fixes`, based on `main` at 0de3eda. Not merged, not deployed.

## What changed
- `index.html`: private content (figures, tasks, calendar events, document links, project details) removed from the public file and loaded after sign-in; signed-out visitors get the request form only (project links, side panels and printing included); sign-out clears page and memory; reload and re-sign-in return to the same tab, shared `#p/…` links open after sign-in; the access check is retried and a renewal never closes the page or clears an AI Workspace draft; status e-mail choice is read before redrawing; live updates never redraw an open task panel; request form uses live counts. The published-CSV fallbacks are gone.
- `apps-script/Code.gs` (`2026-12-25a`): new `?action=hub` (marketing list only) and `?action=availability` (public, counts only); a failed call to Google's token check is an error instead of "not on the list".
- `tests/access-privacy.test.cjs`, `apps-script/SETUP.md`, `.gitignore`.

## Tests run
- `node --test tests/*.test.cjs`: 24 passed (synthetic data, no network). Syntax check of both scripts, `git diff --check`.
- Headless Chromium with mocked feeds: all ten tabs, English and Thai, 1366 px and 390 px. The live web app and real Google sign-in were not exercised.

## Release order
1. Owner: upload the private JSON, set `HUB_FILE`, paste `Code.gs`, deploy a new version, run `selfTest` (see SETUP.md).
2. Merge this branch. The page also works if merged first; the private sections then say they are not set up.
3. Sign in once and check Overview, Projects and Performance; open the page signed out and check the request form.

## Still open
- Removed content remains in the Git history and in older branches.
- PR #41 (paid AI assistant, on hold) touches the same sign-in functions and needs a rebase if it is resumed.
- Medium and Low items from the 25 December audit: live lead numbers on Overview/Performance, part-month Shopee comparison, "Waiting review" and person filters, duplicate task names, date rollover, 2027 projects and calendar rules, phone menu.
