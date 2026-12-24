# AI Assistant and shared coding workflow

## Two separate connections

1. **Coding access**: Claude Code and ChatGPT/Codex can work on the same GitHub repo from different accounts. They share the code and commits, not chat history or subscription limits. See the shared workflow below.
2. **In-dashboard chat**: the GPT and Claude API integrations use independently configured API credentials, not Claude Code or ChatGPT browser session cookies. ChatGPT and Claude subscriptions do not automatically activate the APIs. See [OpenAI API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform) and [Claude API billing](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan).

## Activate the assistant (authorised administrator)

The site and Apps Script must both include the new version. Keep the AI feature disabled until the relevant organisation/account has approved API use and cost.

1. Create or select a dedicated project/API key in the [OpenAI API platform](https://platform.openai.com/api-keys). Sign into the [Claude Console](https://platform.claude.com/) using the alternative Claude account, choose its authorised workspace and create a dedicated API key. Use normal developer credentials, not organisation administration keys, passwords, consumer login tokens or browser cookies.
2. In the existing Apps Script project's **Project settings → Script properties**, set the following. Enter secrets directly in the Apps Script editor. Never paste them into GitHub or chat, add them to front-end settings, or commit a modified local file containing the secrets.
   
   | Property | Value |
   |---|---|
   | `AI_ENABLED` | `false` until the admin approves activation; then `true` |
   | `AI_ALLOWED_EMAILS` | Comma-separated Google sign-in emails explicitly allowed to incur AI usage. Start with the owner only. Must also be in the existing marketing allow list. |
   | `OPENAI_API_KEY` | Dedicated secret OpenAI project key |
   | `OPENAI_MODEL` | Exact supported Responses API model identifier available to the API project |
   | `ANTHROPIC_API_KEY` | Dedicated secret key from the chosen Claude Console workspace |
   | `ANTHROPIC_MODEL` | Exact supported Messages API model identifier available to that workspace |
   | `AI_DAILY_LIMIT` | Optional account-wide combined call cap (default 30; max 200) |
   | `AI_USER_DAILY_LIMIT` | Optional per-user combined call cap (default 10; max 100) |
   
   The caps are request counts, not currency; set spending alerts/limits and review balances in both provider consoles. Output is capped at 1,000 tokens per request and input history is capped at 16,000 characters. A provider error may still incur usage and will consume a reserved call slot. No automatic retries or paid fallbacks.
3. Review and deploy the Apps Script version separately from GitHub Pages: **Deploy → Manage deployments → Edit → New version → Deploy**. Preserve current script properties. Confirm the existing health checks. Merge the reviewed front-end branch to publish the new tab. Do not change the public request form or existing access settings.
4. Once authorised, enable AI and sign into the dashboard. Open **AI Assistant → Refresh connections**. A configured status means the key and model ID are present, not that a live call has succeeded. Select GPT and send a harmless short test; repeat for Claude. These two checks are billable, so run only with permission and available credit. Verify an unlisted account cannot use the assistant. Sign out and confirm the chat disappears.
5. If usage should stop immediately, set `AI_ENABLED` to `false`. To revoke one user, remove that email from `AI_ALLOWED_EMAILS`. Rotate or revoke exposed API keys in the relevant console.

### Privacy

No dashboard rows, files, calendars, client records or prompts are automatically read or transmitted to any model. The chat sends only the user's typed text and recent history for the specifically selected provider. GPT and Claude keep separate chat histories, in memory until sign-out or reload. The server does not store prompts or responses and requests OpenAI `store:false`; provider retention rules still apply. Do not enter confidential or personal data. Outputs are plain text, not executable instructions. No tools, autonomous writes, or background API calls.

## Connect the alternative Claude Code account to the shared project

ChatGPT already has access to the GitHub repository through its GitHub connector. The other Claude account must authorise GitHub on its own account; a ChatGPT/Codex session cannot transfer login credentials or a Claude session automatically.

1. Open [Claude Code](https://claude.ai/code) and sign in with the alternative Claude identity. Follow the official [Claude Code GitHub connection guide](https://code.claude.com/docs/en/claude-code-on-the-web) to connect the GitHub account that owns this repository (or a GitHub identity explicitly authorised to edit it). Limit the GitHub App installation to the necessary repo where possible.
2. Select [bags-and-gloves-dashboard](https://github.com/natthanichalaowork-web/bags-and-gloves-dashboard), not the separate ad dashboard.
3. Open the existing working branch `codex/dashboard-reliability-2026-12-24` while PR #41 is open, or fetch `main` after the PR is merged. Start a Claude Code task with: “Read AGENTS.md and docs/HANDOFF.md; inspect the latest commits and tests before making a new branch. Continue the dashboard from the current verified state. Do not merge or deploy without review.”
4. Use one branch per task; write a concise handoff before switching assistants. Open pull requests instead of editing production concurrently. Shared repository instructions are provided via `AGENTS.md` and a compatible `CLAUDE.md` import.

## Development checks

```bash
node --test tests/*.test.cjs
git diff --check
```

The tests use mock identity, providers and synthetic prompts. They do not confirm live API access, balance, or provider account selection. See [OpenAI Responses API](https://platform.openai.com/docs/api-reference/responses) and [Claude Messages API](https://platform.claude.com/docs/en/api/messages/create).
