# AI Workspace: existing accounts, no dashboard API charges

The AI Workspace tab is available to signed-in dashboard users with verified marketing access.

1. Select a template or enter a non-confidential prompt.
2. Select **Copy prompt**.
3. Open ChatGPT, Claude or Claude Code using the link and your own signed-in account. Paste manually. Review the message before sending.
4. Clear the draft after use. Sign-out also clears the draft; the OS clipboard retains copied text until replaced.

This is an external browser workflow, not embedded model chat. It does not use API keys, bill dashboard API accounts, automatically transfer any dashboard data, or bypass the subscription's own usage limits. No credentials or data are placed in the provider URLs.

## Release and verification

This branch is front-end only and based on the last production version; it does not modify the Apps Script server or require new deployments or script properties.

- Run `node --test tests/web-ai.test.cjs`.
- Sign in on the approved review build. Open AI Workspace, choose a prompt, edit it, copy it and inspect the text. Check the external provider links, Thai toggle, narrow mobile layout and sign-out.
- The Node tests exercise templates, clipboard boundaries, access, fallback, and sign-out. Live browser preview could not be verified in the development environment.
- Paid API activation and the backend reliability changes remain separate under [PR #41](https://github.com/natthanichalaowork-web/bags-and-gloves-dashboard/pull/41). Before resuming that work, rebase it on current main and reconcile the two navigation changes. Do not configure keys, enable billing or deploy the backend without approval.
