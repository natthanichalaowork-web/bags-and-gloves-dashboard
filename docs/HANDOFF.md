# Dashboard handoff — 25 December 2026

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
