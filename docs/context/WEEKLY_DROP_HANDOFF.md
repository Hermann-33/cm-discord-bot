# Weekly Drop — local Codex handoff

Status: PARTIAL for release — signed staging reads and the isolated Discord inactive board passed; release checks remain. Branch task/weekly-drop-discord-board, based on master 2d10fdc36d7c6568d1cde9e4bea19019b2aeb017. Website reference Thin-Tall-Dude/cheaters-market @ 6b82fc5a4c8f0acd3b76da0777b4e6137f24860a. See ADR-0020.

## Local setup (PowerShell)

Inspect Git status first and preserve unrelated changes. Fetch origin and switch to the feature branch (`git switch --track origin/task/weekly-drop-discord-board` on first checkout), then run `git pull --ff-only`. Create an empty `.env` if absent and preserve any existing file. The owner adds values locally using `.env.example` as the reference. Verify `.env` is Git-ignored. Run `npm ci`, `npm test`, `npm run typecheck`, `npm run build` and `git diff --check`.

Keep `DISCORD_WEEKLY_DROP_ENABLED` and `DISCORD_WEEKLY_DROP_BOOTSTRAP` false during preparation. The offline tests take no credentials. Run `node --import tsx --test tests/weeklyDrop/board.test.ts tests/weeklyDrop/service.test.ts` for the fictional board scenarios, mocked transport and refresh lifecycle.

Windows checkout verified on 2026-12-11 at `264d3ef4d95adc22acf0f8388f98006f26206a29` with Node 24.22.1 and npm 11.19.1. All 8 focused and 440 full-suite tests passed, along with typecheck and build. Git's Windows CRLF conversion initially caused support-runtime integrity checks to fail. This clone uses `support-runtime/*.json text eol=lf` in `.git/info/attributes`, and the checked-out JSON bytes match Git exactly.

For the later staging API check, set `CM_WEEKLY_DROP_API_ORIGIN` to the staging value from `.env.example` and enter the owner-supplied `CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET`. Reuse the existing HMAC client ID, key ID and secret. The staging client needs `weekly-drop.current.read` and `weekly-drop.results.read`. The shared configuration loader also requires the base API origin and base Discord fields shown in `.env.example`. The runner requires `DISCORD_WEEKLY_DROP_ENABLED=true`, the isolated `DISCORD_WEEKLY_DROP_CHANNEL_ID`, and either an existing `DISCORD_WEEKLY_DROP_MESSAGE_ID` or `DISCORD_WEEKLY_DROP_BOOTSTRAP=true`. The `api` mode only performs the two signed reads and exits before the Discord client is created, even with the bootstrap flag set. The shared API timeout is optional and defaults to 5000 ms.

For isolated local testing, use `npm run weekly-drop:local -- api` for signed API reads (no Discord connection), then `npm run weekly-drop:local -- board` for board-only staging tests after the owner has confirmed the isolated channel. The runner starts no other production handlers or schedules and refuses the production API origin. Do not run `npm run dev` with the production token alongside Northflank. A separately authorized test application is also acceptable. Use DISCORD_WEEKLY_DROP_BOOTSTRAP=true with no message ID exactly once in the test channel; capture logged ID, then set DISCORD_WEEKLY_DROP_MESSAGE_ID and turn bootstrap off. Do not auto-replace a missing message. Use fictional active/winner fixtures only in isolated test surfaces; never publish them as real. Validate every state, privacy withdrawal, API failure, edit dedupe, restarts, overlap, wrong guild/author, and desktop/mobile appearance. Obtain actual Discord screenshots. Do not run the production bot from this branch or register commands. Do not merge website or bot branches.

Production transition, only after explicit authorization: remove CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET and set origin to https://cheaters.market (or leave blank). Confirm production read scopes, configure final channel and bootstrap deliberately, capture ID, disable bootstrap and enable refresh. Existing bot API origin remains unchanged.

## Isolated Discord validation — 2026-12-11

Both signed staging reads returned an inactive giveaway and no historical result. Bootstrap made one bot-owned Components V2 message in the operator-confirmed private test channel. The outbound payload disabled mention parsing, and Discord returned no parsed mentions. The test message ID is retained in the ignored local `.env` with both Weekly Drop flags set to `false`.

The first restart edited identical content because the Discord read-back added small separator spacing and a false container spoiler flag. The renderer now supplies those defaults, and the regression test exercises Discord's returned shape. Two subsequent fresh processes fetched the saved message and each issued zero creates and zero edits. The channel still contained exactly one board. The focused tests, all 440 full-suite tests, typecheck and build passed after the fix.

The live board was visually verified in Discord's web client at desktop width. A 390 px browser viewport kept the sidebar and clipped the message panel. Native mobile rendering is unverified.

## Local fictional board previews

Run one command per scenario. Each invocation patches the same private test board and exits. The first argument selects the giveaway state and the second selects results. Results default to `none`. Both Weekly Drop runtime flags can stay false. Keep the staging board refresher stopped while reviewing a preview so it does not replace the fictional payload.

```powershell
npm run weekly-drop:preview -- active none
npm run weekly-drop:preview -- upcoming none
npm run weekly-drop:preview -- inactive none
npm run weekly-drop:preview -- paused none
npm run weekly-drop:preview -- inactive pending
npm run weekly-drop:preview -- active completed
npm run weekly-drop:preview -- active anonymous
npm run weekly-drop:preview -- active unawarded
npm run weekly-drop:preview -- inactive no-awards
```

The local tool reads the existing `DISCORD_BOT_TOKEN`, parses its fictional fixtures with the Weekly Drop response schemas, and renders them using the existing Components V2 board renderer. It requires the fixed private test channel and the bot-owned message with the Weekly Drop board heading. It only reads Discord metadata and patches that message. The board is labeled **TEST PREVIEW**, both link buttons are disabled by default, and the footer shows when the preview was rendered. The preview has no CM API client or bot gateway connection.

Run `node --import tsx --test tests/weeklyDrop/preview.test.ts` to verify the synthetic cases and Discord write restrictions without credentials. The preview tests use mocked Discord REST calls. All 444 tests, typecheck and build passed locally.

Live validation on 2026-12-11 used `npm run weekly-drop:preview -- active completed` with both Weekly Drop runtime flags false. Discord accepted the edit to the existing private Components V2 board. Read-back confirmed the TEST PREVIEW label, open entries, three fictional winners, disabled website buttons and zero parsed mentions. The channel's message IDs were identical before and after the edit. The check used Discord REST and did not cover desktop or mobile layout.

## Design V3

The Components V2 board uses a green giveaway panel, a purple spotlight when the active giveaway has consented names, and a gold results panel. Username and ticket-count consent are displayed independently. The results distinguish pending processing, no published result, completed awards and unawarded positions.

The board footer records the last successful refresh as a Discord relative timestamp. The existing five-minute timer advances it when both API reads and the Discord edit succeed, including when underlying giveaway data is unchanged. Failed API reads clear stale spotlight or winners and carry forward the timestamp from the stored message, including after a restart. If Discord rejects an edit, the last published footer remains in place.

Validated the V3 `active completed` preview on 2026-12-11. Discord returned the same private test message with all three accents, both disabled website buttons, the TEST PREVIEW label and zero parsed mentions. The channel message IDs stayed the same. The board was visually verified in Discord's desktop web client and left on this fictional scenario. All 445 tests, typecheck, build and the diff check passed. The scheduled refresh and its failure behavior were exercised with mocked reads, Discord edits and timers. Native mobile layout remains unverified.

## Design V4

One state-colored Components V2 container holds the giveaway, optional Community Spotlight, results and refresh footer. The status is inline with the heading because Discord Text Display has no alignment field. The results heading says “Last Week's Winners” only when the completed result belongs to the immediately preceding UTC week. The board recognizes V3 and V4 heading and footer formats so an existing message can carry forward its previous timestamp through a failed refresh.

The website's spotlight projection returns only consented usernames from the current linked Discord identity. The user-facing spotlight opt-in authorizes username display. Winner celebration mentions have separate consent. The bot uses escaped usernames and does no account lookup. Spotlight mentions require a separately approved website projection and consent for displaying the active linked Discord ID. The website rotates its selection by UTC calendar day and rechecks eligibility and consent on reads. The bot displays the returned names on its five-minute refresh cadence. [Response schema](https://github.com/Thin-Tall-Dude/cheaters-market/blob/6b82fc5a4c8f0acd3b76da0777b4e6137f24860a/lib/internal-integrations-weekly-drop-schemas.ts), [spotlight selection](https://github.com/Thin-Tall-Dude/cheaters-market/blob/6b82fc5a4c8f0acd3b76da0777b4e6137f24860a/migrations/20261208150000_add_weekly_drop_customer_projections.sql#L54-L82), [display preferences](https://github.com/Thin-Tall-Dude/cheaters-market/blob/6b82fc5a4c8f0acd3b76da0777b4e6137f24860a/app/weekly-drop/weekly-privacy.tsx#L35-L55).

Validated the `active completed` preview on 2026-12-11 with both runtime flags false. Discord accepted one green container on the existing private board. Both link buttons were disabled, the TEST PREVIEW label remained visible, no mentions were parsed, and the channel's message IDs stayed the same. Desktop web rendering was inspected. All 448 tests, typecheck, build and the diff check passed. Native mobile rendering and the live five-minute schedule were outside this check.

## Design V5

The active board places the prize pool below the CM Weekly Drop heading without a status badge. The other states retain their accents and status copy. Large native dividers separate the countdown, entry instructions, Spotlight and results. Dates, prize values, the ticket conversion rate and cap come from the existing response. The one-ticket minimum for positive eligible spend reflects the [website's participation calculation](https://github.com/Thin-Tall-Dude/cheaters-market/blob/6b82fc5a4c8f0acd3b76da0777b4e6137f24860a/migrations/20261208140000_add_weekly_drop_draws_and_awards.sql#L117-L125).

The single-line update footer is a top-level Text Display on the same message. The refresh still reads prior timestamps from V3 and V4 boards, including V4's footer inside the container. The five-minute schedule and failure behavior are unchanged. The preview serializes both top-level components and continues to disable links and suppress mentions.

Validated the V5 `active completed` preview on 2026-12-11 with both runtime flags false. Discord accepted the existing message edit with one green container and the external footer, no parsed mentions and no new messages. Inspected the desktop web layout and left the board on the fictional preview. All 448 tests, typecheck, build and the diff check passed. Native mobile rendering and live scheduled refreshes remain unverified.

Final copy uses “Earliest draw:”, “Any eligible spend earns at least 1 ticket.” and “Featured participants, not giveaway winners. No ranking.” The V5 layout and conditional eligibility copy are preserved.

For a private click test, run `npm run weekly-drop:preview -- active completed --enable-links`. The opt-in keeps the canonical website destinations on both native buttons for that render. Running without the flag restores disabled preview buttons. Both buttons were clicked in Discord desktop web on 2026-12-11. They opened `/weekly-drop` and `/weekly-drop#results` on `cheaters.market` respectively after Discord's link confirmation. Both showed Page Not Found, and a read-only HEAD request confirmed HTTP 404 from the production route. The site showed no fictional preview content. Sign-in, post-sign-in routing and scrolling to results are pending a working production route. The private board remains on the enabled-button preview. All 449 tests, typecheck, build and diff check passed.

Before release, verify native mobile rendering, the five-minute live refresh cadence, bootstrap safeguards and failure handling in the isolated environment, and CI for the final revision. Confirm the production credential's two read scopes and final channel after explicit release authorization. Update canonical context/codebase map and audit with actual evidence before merge.
