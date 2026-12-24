# Dashboard handoff — 24 December 2026

## Working state

- Production is based on the previous merged Marketing Team Hub release. The latest backend health check passed all 15 checks on script version 2026-12-17b.
- Code under review: `codex/dashboard-reliability-2026-12-24`, [draft PR #41](https://github.com/natthanichalaowork-web/bags-and-gloves-dashboard/pull/41).
- The branch adds calendar visibility filtering, stricter Design drive scan checks and authentication race guards; it also adds an optional GPT/Claude Assistant tab, a server-side provider router, spend safeguards, and shared coding instructions.
- Verification: `node --test tests/*.test.cjs` passes 16 cases using mocked API calls and synthetic data. Front-end and Apps Script syntax checked; no production changes or chargeable API tests have been made.
- The assistant is intentionally opt-in/disabled until the administrator sets the properties in [AI-SETUP.md](AI-SETUP.md) and authorises testing. Neither provider key nor the alternative Claude account's GitHub connection is assumed or confirmed.

## Next steps

1. Review the PR, including the existing dashboard layout and account boundaries.
2. Obtain the owner's approval for production release; deploy the changed Apps Script separately, preserving existing properties.
3. The owner signs into the alternative Claude account and grants the minimum GitHub access needed. Verify it can open the correct repo and branch.
4. Configure API projects/keys privately through Script Properties, start with only the owner's dashboard login on the AI allow list, then enable and verify both model connections using small explicitly authorised test calls.
5. For further requests, work from the latest verified branch and use a draft PR/handoff rather than silently changing live data.
