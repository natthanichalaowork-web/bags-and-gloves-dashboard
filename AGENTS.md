# Marketing Team Hub – shared coding instructions

This repository is the source of truth for work by ChatGPT/Codex, Claude Code and human maintainers.

- Front-end: `index.html` (static GitHub Pages site; English and Thai; responsive).
- Server: `apps-script/Code.gs` (deployed separately via Apps Script; dates and reports use Asia/Bangkok).
- Office PC scanner: `drive-sync/` (Windows; private configuration stays off Git).
- Keep production on `main`. Fetch before editing, use a task-specific branch, and inspect open PRs to avoid overlapping work. When continuing an existing assignment, work from its verified branch and head commit, not an old local copy.
- Use `node --test tests/*.test.cjs` for regression checks. Check the syntax of all edited JavaScript and run `git diff --check`. Tests use synthetic data and mock provider calls; never use live company records or funded API calls in routine tests.
- Keep the Request work form public and other dashboard content behind the existing sign-in gate. AI use requires the separate AI allow list and must not be enabled automatically.
- This is a public repository. Do not commit secrets, Google ID tokens, API keys, private configuration, company records, personal data or office-network paths. Do not add any new private snapshots. Avoid putting sensitive information into public issues, commits or PRs.
- Never silently send data to an AI provider or automatically fail over to a different billed provider. Keep chats in memory only unless the owner expressly requests another storage policy. Treat all provider replies as untrusted text.
- Do not run real Apps Script mutations, send messages, change sharing, enable billing, merge, or deploy production unless specifically authorised. Preserve script properties when updating the implementation.
- In the handoff, record changed files, branch/PR, tests actually run, and outstanding steps in `docs/HANDOFF.md` or the PR description. No secrets or private data. The next assistant should read that record and inspect the current branch.
- Follow the existing brand, mobile layout, translations and access controls. Avoid new dependencies unless needed.
