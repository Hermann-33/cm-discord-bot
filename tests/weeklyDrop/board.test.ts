import assert from "node:assert/strict";
import test from "node:test";
import { ButtonStyle, ComponentType, MessageFlags, SeparatorSpacingSize } from "discord.js";
import { loadWeeklyDropConfig, WEEKLY_DROP_STAGING_ORIGIN } from "../../src/config/weeklyDrop";
import { weeklyDropCurrentResponse, weeklyDropResultsResponse } from "../../src/api/weeklyDrop";
import { buildWeeklyDropBoard, isWeeklyDropBoardHeading, readWeeklyDropTimestamp, WEEKLY_DROP_BOARD_HEADING } from "../../src/weeklyDrop/format";
import { InternalApiClient } from "../../src/api/client";

const websiteUrl = "https://cheaters.market/weekly-drop";
const period = { weekStart: "2026-12-14", startsAt: "2026-12-14T00:00:00.000Z",
  endsAt: "2026-12-21T00:00:00.000Z", drawAfter: "2026-12-22T00:00:00.000Z" };
const rules = { currency: "USD", prizeType: "store_credit", prizeCents: [4000, 2000, 1000],
  poolCents: 7000, centsPerTicket: 200, ticketCap: 25 };
const current = (state: "open" | "upcoming" | "inactive" | "paused") => weeklyDropCurrentResponse.parse({
  state, period: state === "open" || state === "paused" ? period : null,
  rules: state === "inactive" ? null : rules, nextStart: state === "upcoming" ? period.startsAt : null,
  spotlight: state === "open" ? ["nightrelay"] : [], websiteUrl
});
const results = (status: "complete" | "reconciling" | "draw_pending" | "awarding", awards: unknown[] = []) =>
  weeklyDropResultsResponse.parse({ result: { weekStart: "2026-12-07", status, awards }, websiteUrl: websiteUrl + "#results" });
const empty = weeklyDropResultsResponse.parse({ result: null, websiteUrl: websiteUrl + "#results" });
const reviewDate = new Date("2026-12-14T00:00:00Z");
const render = (c: Parameters<typeof buildWeeklyDropBoard>[0], r: Parameters<typeof buildWeeklyDropBoard>[1], now = reviewDate) =>
  JSON.stringify(buildWeeklyDropBoard(c, r, undefined, now).components.map(x => x.toJSON()));

test("renders one state-colored container and external footer without a live indicator", () => {
  for (const [state, color, status, detail] of [
    ["open", 0x2ecc71, null, /Entries close/],
    ["upcoming", 0x5865f2, "🔵 UPCOMING", /Opens <t:/],
    ["paused", 0xf0b232, "🟡 PAUSED", /Entries and draw processing are suspended/],
    ["inactive", 0x80848e, null, /No giveaway is currently scheduled/]
  ] as const) {
    const payload = buildWeeklyDropBoard(current(state), empty, undefined, reviewDate);
    const [board, footer] = payload.components.map(component => component.toJSON());
    assert.deepEqual(payload.components.map(component => component.toJSON().type), [ComponentType.Container, ComponentType.TextDisplay]);
    assert.ok(board.type === ComponentType.Container && footer.type === ComponentType.TextDisplay);
    assert.equal(board.accent_color, color);
    assert.deepEqual(board.components[0], { type: ComponentType.TextDisplay,
      content: status ? `${WEEKLY_DROP_BOARD_HEADING} · ${status}` : WEEKLY_DROP_BOARD_HEADING });
    const text = JSON.stringify(board);
    assert.match(text, detail);
    assert.doesNotMatch(text, /\bLIVE\b|Refreshes every 5 minutes/);
    assert.equal(footer.content, "-# Update time unavailable · Refreshes every 5 minutes");
    if (state !== "open") assert.doesNotMatch(text, /Entries close|Community Spotlight/);
    if (state === "paused") assert.doesNotMatch(text, /View My Entries|PRIZE POOL/);
  }
});

test("keeps prize hierarchy and API-derived entry terms above Spotlight and results", () => {
  const open = current("open");
  assert.ok(open.rules);
  const active = buildWeeklyDropBoard({ ...open, rules: { ...open.rules, centsPerTicket: 375, ticketCap: 17 } },
    empty, 1_800_000_000, reviewDate);
  const board = active.components[0].toJSON();
  assert.equal(active.flags, MessageFlags.IsComponentsV2);
  const text = board.components.filter(item => item.type === ComponentType.TextDisplay).map(item => item.content).join("\n");
  assert.match(text, /^# \$70\.00 PRIZE POOL\nPrizes in CM store credit\.$/m);
  assert.match(text, /# 🥇 \$40\.00\n-# FIRST DRAW\n## 🥈 \$20\.00\n-# SECOND DRAW\n## 🥉 \$10\.00\n-# THIRD DRAW/);
  const close = Date.parse(period.endsAt) / 1000;
  const draw = Date.parse(period.drawAfter) / 1000;
  assert.match(text, new RegExp("Entries close <t:" + close + ":R>"));
  assert.match(text, new RegExp("Closes: <t:" + close + ":f>"));
  assert.match(text, new RegExp("Earliest draw: <t:" + draw + ":f>"));
  assert.match(text, /\*\*🎟️ How to enter\*\*\n## \$3\.75 eligible spend = 1 ticket\nTickets earned automatically\.\n-# Any eligible spend earns at least 1 ticket\.\n-# Maximum 17 tickets per person\./);
  assert.match(text, /PRIZE POOL[\s\S]*Community Spotlight[\s\S]*Weekly Drop Results/);
  for (const heading of ["Entries close", "How to enter", "Community Spotlight", "Weekly Drop Results"]) {
    const index = board.components.findIndex(item => item.type === ComponentType.TextDisplay && item.content.includes(heading));
    const separator = board.components[index - 1];
    assert.ok(separator?.type === ComponentType.Separator);
    assert.equal(separator.spacing, SeparatorSpacingSize.Large);
    assert.equal(separator.divider, true);
  }
  const [entryRow, resultsRow] = board.components.filter(item => item.type === ComponentType.ActionRow);
  for (const [button, label, url] of [
    [entryRow?.components[0], "View My Entries", websiteUrl],
    [resultsRow?.components[0], "View All Results", websiteUrl + "#results"]
  ] as const) {
    assert.ok(button?.type === ComponentType.Button && button.style === ButtonStyle.Link);
    assert.equal(button.label, label);
    assert.equal(button.url, url);
    assert.notEqual(button.disabled, true);
  }
  assert.equal(board.components.at(-1)?.type, ComponentType.ActionRow);
  const footer = active.components[1].toJSON();
  assert.deepEqual(footer, { type: ComponentType.TextDisplay, content: "-# Updated <t:1800000000:R> · Refreshes every 5 minutes" });
  assert.equal(readWeeklyDropTimestamp(footer), 1_800_000_000);
  assert.equal(readWeeklyDropTimestamp({ ...board, components: [{ type: ComponentType.TextDisplay,
    content: "-# 🔄 Last updated: <t:1800000000:R>\n-# Automatically refreshes every 5 minutes." }] }), 1_800_000_000);
  assert.equal(readWeeklyDropTimestamp({ type: ComponentType.TextDisplay, content: "-# Last updated <t:1800000000:R>" }), 1_800_000_000);
  assert.doesNotMatch(render({ ...open, rules: null }, empty), /How to enter|Any eligible spend earns at least 1 ticket|Maximum .* tickets/);
});

test("Spotlight displays only permitted username strings and never infers a mention", () => {
  const usernames = ["sample.fox", "123456789012345678", "fictional"];
  const open = current("open");
  for (const spotlight of [["<@123456789012345678>"], [{ username: "sample.fox", discordUserId: "123456789012345678" }]]) {
    assert.equal(weeklyDropCurrentResponse.safeParse({ ...open, spotlight }).success, false);
  }
  const [board] = buildWeeklyDropBoard(weeklyDropCurrentResponse.parse({ ...open, spotlight: usernames }), empty).components;
  const spotlight = board.toJSON().components.find(item => item.type === ComponentType.TextDisplay && item.content.includes("Community Spotlight"));
  assert.ok(spotlight?.type === ComponentType.TextDisplay);
  assert.ok(spotlight.content.includes("sample\\.fox · 123456789012345678 · fictional"));
  assert.match(spotlight.content, /-# Featured participants, not giveaway winners\. No ranking\./);
  assert.doesNotMatch(spotlight.content, /<@|tickets|statistics/);
  assert.doesNotMatch(render({ ...current("open"), spotlight: [] }, empty), /Community Spotlight/);
});
test("results respect independent consent, partial and zero awards, and processing states", () => {
  const complete = render(current("open"), results("complete", [
    { drawPosition: 2, prizeCents: 1500, winnerName: null, winnerTickets: 37 },
    { drawPosition: 3, prizeCents: 1000, winnerName: "mintsignal", winnerTickets: null }
  ]));
  assert.match(complete, /\*\*🥈 \$15\.00 — Anonymous\*\*\\n-# 37 tickets/);
  assert.match(complete, /\*\*🥉 \$10\.00 — mintsignal\*\*\\n-# 1 unawarded/);
  assert.match(complete, /Dec 7.*13, 2026 \(UTC\)/);
  assert.doesNotMatch(complete, /Draw complete/);
  assert.match(complete, /\*\*\$25\.00\*\* total CM store credit awarded/);
  assert.match(render(current("inactive"), results("complete")), /Draw complete.*\*\*\$0\.00\*\* total CM store credit awarded.*No prizes were awarded/);
  for (const [status, copy] of [
    ["reconciling", /Eligibility reconciliation underway/],
    ["draw_pending", /Draw awaiting processing/],
    ["awarding", /Awards are being processed/]
  ] as const) {
    const pending = render(current("open"), results(status));
    assert.match(pending, copy);
    assert.match(pending, /Last Week's Results/);
    assert.doesNotMatch(pending, /Last Week's Winners|total CM store credit awarded|unawarded/);
  }
  assert.doesNotMatch(render(null, null), /nightrelay|mintsignal|No giveaway/);
  assert.match(render(null, null), /temporarily unavailable/);
});

test("only labels the actual previous UTC week as last week's winners", () => {
  const completed = results("complete");
  assert.match(render(null, completed), /Last Week's Winners/);
  for (const date of ["2026-12-13T23:59:59Z", "2026-12-21T00:00:00Z"]) {
    const text = render(null, completed, new Date(date));
    assert.match(text, /Weekly Drop Results.*Dec 7.*13, 2026/);
    assert.doesNotMatch(text, /Last Week's Winners/);
  }
});
test("strict contract rejects unsafe links, invalid weeks and pending awards", () => {
  assert.equal(weeklyDropCurrentResponse.safeParse({ ...current("open"), websiteUrl: "https://evil.invalid" }).success, false);
  assert.equal(weeklyDropResultsResponse.safeParse({ ...empty, result: { weekStart: "2026-12-08", status: "complete", awards: [] } }).success, false);
  assert.equal(weeklyDropResultsResponse.safeParse({ ...empty, result: { weekStart: "2026-12-07", status: "awarding", awards: [{ drawPosition: 1, prizeCents: 1, winnerName: null, winnerTickets: null }] } }).success, false);
});
test("staging configuration is opt-in and refuses production bypass", () => {
  assert.equal(loadWeeklyDropConfig({}), null);
  const env = { DISCORD_WEEKLY_DROP_ENABLED: "true", DISCORD_WEEKLY_DROP_CHANNEL_ID: "123456", DISCORD_WEEKLY_DROP_BOOTSTRAP: "true" };
  assert.throws(() => loadWeeklyDropConfig({ ...env, CM_WEEKLY_DROP_API_ORIGIN: WEEKLY_DROP_STAGING_ORIGIN }));
  assert.throws(() => loadWeeklyDropConfig({ ...env, CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET: "fictional" }));
  assert.equal(loadWeeklyDropConfig({ ...env, CM_WEEKLY_DROP_API_ORIGIN: WEEKLY_DROP_STAGING_ORIGIN, CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET: "fictional" })?.transport.origin, WEEKLY_DROP_STAGING_ORIGIN);
});
test("staging header and origin are scoped to Weekly Drop requests", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ ok: true, requestId: "00000000-0000-4000-8000-000000000001",
      data: String(url).endsWith("/current") ? current("inactive") : String(url).endsWith("/results") ? empty : { leaderboards: [] } });
  };
  const api = new InternalApiClient({ origin: "https://cheaters.market", clientId: "test", keyId: "test",
    hmacSecret: Buffer.alloc(32, 1), timeoutMs: 5000 }, { fetch: mock, nowMs: Date.now, nonce: () => "00000000-0000-4000-8000-000000000001" },
    { origin: WEEKLY_DROP_STAGING_ORIGIN, bypassSecret: "fictional" });
  await api.fetchWeeklyDropCurrent(); await api.fetchWeeklyDropResults();
  // Even if the existing leaderboard schema rejects a fixture, inspect its real request.
  await api.fetchLeaderboards().catch(() => undefined);
  for (const call of calls.slice(0, 2)) {
    assert.ok(call.url.startsWith(WEEKLY_DROP_STAGING_ORIGIN));
    assert.equal(new Headers(call.init?.headers).get("x-vercel-protection-bypass"), "fictional");
    assert.equal(call.init?.redirect, "error"); assert.equal(call.init?.body, "{}");
    assert.ok(new Headers(call.init?.headers).get("X-CM-Signature"));
  }
  assert.ok(calls[2].url.startsWith("https://cheaters.market"));
  assert.equal(new Headers(calls[2].init?.headers).get("x-vercel-protection-bypass"), null);
});

test("inactive board removes only the badge and preserves legacy board markers", () => {
  const payload = buildWeeklyDropBoard(current("inactive"), empty, 1_800_000_000, reviewDate);
  const board = payload.components[0].toJSON();
  const text = JSON.stringify(board);
  assert.doesNotMatch(text, /⚪|INACTIVE/);
  assert.match(text, /No giveaway is currently scheduled/);
  assert.match(text, /No results have been published yet/);
  const links = board.components.filter(item => item.type === ComponentType.ActionRow);
  assert.equal(links.length, 2);
  for (const [row, label, url] of [
    [links[0], "View My Entries", websiteUrl],
    [links[1], "View All Results", websiteUrl + "#results"]
  ] as const) {
    const button = row?.components[0];
    assert.ok(button?.type === ComponentType.Button && button.style === ButtonStyle.Link);
    assert.equal(button.label, label);
    assert.equal(button.url, url);
  }
  assert.equal(payload.components[1].toJSON().content, "-# Updated <t:1800000000:R> · Refreshes every 5 minutes");
  for (const suffix of ["", " · ⚪ INACTIVE", " · 🟢 LIVE", " · 🔵 UPCOMING", " · 🟡 PAUSED"]) {
    assert.equal(isWeeklyDropBoardHeading(WEEKLY_DROP_BOARD_HEADING + suffix), true);
  }
  assert.equal(isWeeklyDropBoardHeading(WEEKLY_DROP_BOARD_HEADING + " · unrelated"), false);
});
