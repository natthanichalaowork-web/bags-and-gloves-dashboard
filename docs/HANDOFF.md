# Dashboard handoff — 25 December 2026 (second branch: Medium fixes)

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
