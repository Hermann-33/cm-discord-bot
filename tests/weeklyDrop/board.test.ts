import assert from "node:assert/strict";
import test from "node:test";
import { loadWeeklyDropConfig, WEEKLY_DROP_STAGING_ORIGIN } from "../../src/config/weeklyDrop";
import { weeklyDropCurrentResponse, weeklyDropResultsResponse } from "../../src/api/weeklyDrop";
import { buildWeeklyDropBoard } from "../../src/weeklyDrop/format";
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
const render = (c: Parameters<typeof buildWeeklyDropBoard>[0], r: Parameters<typeof buildWeeklyDropBoard>[1]) =>
  JSON.stringify(buildWeeklyDropBoard(c, r).components.map(x => x.toJSON()));
test("renders all states and configurable terms, no paused entry prompt", () => {
  const open = render(current("open"), empty);
  assert.match(open, /\$70/); assert.match(open, /\$2/); assert.match(open, /25 tickets/);
  assert.match(open, /nightrelay/); assert.match(open, /No results/);
  assert.match(render(current("upcoming"), empty), /Upcoming giveaway/);
  assert.match(render(current("inactive"), empty), /No giveaway/);
  const paused = render(current("paused"), empty);
  assert.match(paused, /temporarily paused/); assert.doesNotMatch(paused, /View my entries|Entries close|nightrelay/);
});
test("results respect independent consent, partial and zero awards, and processing states", () => {
  const complete = render(current("open"), results("complete", [
    { drawPosition: 2, prizeCents: 1500, winnerName: null, winnerTickets: 37 },
    { drawPosition: 3, prizeCents: 1000, winnerName: "mintsignal", winnerTickets: null }
  ]));
  assert.match(complete, /Anonymous.*37 tickets/); assert.match(complete, /mintsignal/);
  assert.doesNotMatch(complete, /mintsignal[^"]*tickets/);
  assert.match(complete, /1 unawarded/); assert.match(complete, /Dec 7, 2026/);
  assert.match(render(current("inactive"), results("complete")), /No prizes were awarded/);
  for (const status of ["reconciling", "draw_pending", "awarding"] as const) {
    assert.doesNotMatch(render(current("open"), results(status)), /Latest winners/);
  }
  assert.doesNotMatch(render(null, null), /nightrelay|mintsignal|No giveaway/);
  assert.match(render(null, null), /temporarily unavailable/);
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
