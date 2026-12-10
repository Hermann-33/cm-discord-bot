# Weekly Drop — local Codex handoff

Status: PARTIAL — implementation candidate, local/CI/live validation pending. Branch task/weekly-drop-discord-board, based on master 2d10fdc36d7c6568d1cde9e4bea19019b2aeb017. Website reference Thin-Tall-Dude/cheaters-market @ 6b82fc5a4c8f0acd3b76da0777b4e6137f24860a. See ADR-0020.

## Local setup (PowerShell)

Inspect git status first, preserve unrelated changes. Fetch origin and switch to the feature branch (git switch --track origin/task/weekly-drop-discord-board on first checkout). Run npm ci, npm test, npm run typecheck, npm run build and git diff --check. If .env is absent, copy .env.example to .env; otherwise append only missing keys, never overwrite existing values. Owner fills actual secrets locally. Never display or commit .env.

Keep DISCORD_WEEKLY_DROP_ENABLED=false until testing is authorized. Set DISCORD_WEEKLY_DROP_CHANNEL_ID to the isolated read-only test channel. Set CM_WEEKLY_DROP_API_ORIGIN=https://cheaters-market-dprh50y37-joes-projects-950642e6.vercel.app and CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET to the owner-supplied automation secret. Reuse existing HMAC credentials. Website owner reports both scopes are enabled on staging and current inactive / result null; verify independently with signed read-only calls. No live draw or mutation.

For isolated board-only testing, avoid running the full bot alongside Northflank: the full entry point also handles existing commands/tickets and leaderboard updates. Add/validate a dedicated local runner or use a separately authorized test bot before connecting to Discord. The feature service is independently instantiable. Use DISCORD_WEEKLY_DROP_BOOTSTRAP=true with no message ID exactly once in the test channel; capture logged ID, then set DISCORD_WEEKLY_DROP_MESSAGE_ID and turn bootstrap off. Do not auto-replace a missing message. Use fictional active/winner fixtures only in isolated test surfaces; never publish them as real. Validate every state, privacy withdrawal, API failure, edit dedupe, restarts, overlap, wrong guild/author, and desktop/mobile appearance. Obtain actual Discord screenshots. Do not run the production bot from this branch or register commands. Do not merge website or bot branches.

Production transition, only after explicit authorization: remove CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET and set origin to https://cheaters.market (or leave blank). Confirm production read scopes, configure final channel and bootstrap deliberately, capture ID, disable bootstrap and enable refresh. Existing bot API origin remains unchanged.

Remaining work: run full checks; add service lifecycle and transport negative tests; verify isolated local runner, real inactive API and Discord UI. Update canonical context/codebase map and audit with actual evidence before merge.
