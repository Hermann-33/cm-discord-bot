import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType, ComponentType, SeparatorSpacingSize, type Client } from "discord.js";
import { WeeklyDropService } from "../../src/weeklyDrop/service";
import { buildWeeklyDropBoard } from "../../src/weeklyDrop/format";
import type { WeeklyDropConfig } from "../../src/config/weeklyDrop";
import { weeklyDropCurrentResponse, weeklyDropResultsResponse } from "../../src/api/weeklyDrop";

const current = weeklyDropCurrentResponse.parse({
  state: "open", period: { weekStart: "2026-12-14", startsAt: "2026-12-14T00:00:00Z",
    endsAt: "2026-12-21T00:00:00Z", drawAfter: "2026-12-22T00:00:00Z" },
  rules: { currency: "USD", prizeType: "store_credit", prizeCents: [2500, 1500, 1000],
    poolCents: 5000, centsPerTicket: 100, ticketCap: 50 },
  nextStart: null, spotlight: ["fictional"], websiteUrl: "https://cheaters.market/weekly-drop"
});
const results = weeklyDropResultsResponse.parse({
  result: { weekStart: "2026-12-07", status: "complete", awards: [
    { drawPosition: 1, prizeCents: 2500, winnerName: "FictionalWinner", winnerTickets: null }
  ] },
  websiteUrl: "https://cheaters.market/weekly-drop#results"
});
const config: WeeklyDropConfig = { channelId: "123456", messageId: "234567", bootstrap: false,
  transport: { origin: "https://cheaters.market" } };
const INITIAL_TIME = Date.parse("2026-12-14T00:00:00Z");
const FIVE_MINUTES_MS = 300_000;
type BoardComponents = ReturnType<typeof buildWeeklyDropBoard>["components"];

function discordComponents(components: BoardComponents) {
  return components.map(component => ({
    toJSON() {
      const container = component.toJSON();
      if (container.type !== ComponentType.Container) return container;
      return {
        ...container,
        spoiler: container.spoiler ?? false,
        components: container.components.map(item => item.type === ComponentType.Separator
          ? { ...item, spacing: item.spacing ?? SeparatorSpacingSize.Small }
          : item)
      };
    }
  }));
}

function fake(guildId = "345678", authorId = "456789") {
  const initial = buildWeeklyDropBoard(current, results, INITIAL_TIME / 1000, new Date(INITIAL_TIME)).components;
  const stats = { edits: 0, sends: 0, failRead: false, failResults: false, failEdit: false,
    currentReads: 0, now: INITIAL_TIME, last: JSON.stringify(initial.map(component => component.toJSON())) };
  const message = {
    id: "234567", author: { id: authorId }, components: discordComponents(initial),
    edit: async (payload: { components: BoardComponents; allowedMentions: unknown }) => {
      if (stats.failEdit) throw new Error("Discord edit failed");
      stats.edits++;
      message.components = discordComponents(payload.components);
      stats.last = JSON.stringify(payload.components.map(c => c.toJSON()));
      assert.deepEqual(payload.allowedMentions, { parse: [], users: [], roles: [], repliedUser: false });
    }
  };
  const channel = {
    type: ChannelType.GuildText, guildId,
    messages: { fetch: async () => message },
    send: async () => { stats.sends++; return message; }
  };
  const client = { channels: { fetch: async () => channel }, user: { id: "456789" } } as unknown as Client;
  const api = { fetchWeeklyDropCurrent: async () => {
    stats.currentReads++; if (stats.failRead) throw new Error("unavailable"); return current;
  }, fetchWeeklyDropResults: async () => {
    if (stats.failResults) throw new Error("unavailable");
    return results;
  } };
  return { client, api, stats };
}
const footer = (at: number) => `Updated <t:${at / 1000}:R> · Refreshes every 5 minutes`;

test("unchanged data gets a fresh timestamp every five minutes with no edits between ticks", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const {client, api, stats} = fake();
  const service = new WeeklyDropService(config, "345678", client, api, () => stats.now);
  context.after(() => service.stop());
  await service.start();
  assert.equal(stats.edits, 0);
  stats.now += 60_000;
  context.mock.timers.tick(60_000);
  assert.equal(stats.currentReads, 1);
  assert.equal(stats.edits, 0);

  stats.now += FIVE_MINUTES_MS - 60_000;
  context.mock.timers.tick(FIVE_MINUTES_MS - 60_000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(stats.currentReads, 2);
  assert.equal(stats.edits, 1);
  assert.ok(stats.last.includes(footer(stats.now)));
  await service.refresh(); assert.equal(stats.edits, 1);
  assert.equal(stats.sends, 0);
});

test("failed reads and failed Discord edits preserve the last successful timestamp across restarts", async () => {
  const {client, api, stats} = fake();
  const service = new WeeklyDropService(config, "345678", client, api, () => stats.now);
  stats.now += FIVE_MINUTES_MS;
  stats.failEdit = true;
  await service.refresh();
  assert.equal(stats.edits, 0);
  assert.ok(stats.last.includes(footer(INITIAL_TIME)));

  stats.now += FIVE_MINUTES_MS;
  stats.failEdit = false;
  stats.failRead = true;
  await service.refresh(); assert.equal(stats.edits, 1);
  assert.doesNotMatch(stats.last, /\bfictional\b/);
  assert.match(stats.last, /Current giveaway temporarily unavailable/);
  assert.ok(stats.last.includes(footer(INITIAL_TIME)));

  stats.now += FIVE_MINUTES_MS;
  const restarted = new WeeklyDropService(config, "345678", client, api, () => stats.now);
  await restarted.refresh(); assert.equal(stats.edits, 1);
  stats.failRead = false;
  stats.failResults = true;
  await restarted.refresh(); assert.equal(stats.edits, 2);
  assert.doesNotMatch(stats.last, /FictionalWinner/);
  assert.match(stats.last, /Results temporarily unavailable/);
  assert.ok(stats.last.includes(footer(INITIAL_TIME)));

  stats.now += FIVE_MINUTES_MS;
  stats.failResults = false;
  await restarted.refresh(); assert.equal(stats.edits, 3);
  assert.ok(stats.last.includes(footer(stats.now)));
  assert.equal(stats.sends, 0);
});
test("wrong guild or author cannot edit or create", async () => {
  for (const entry of [fake("999999"), fake("345678", "999999")]) {
    const service = new WeeklyDropService(config, "345678", entry.client, entry.api);
    await service.refresh();
    assert.equal(entry.stats.edits, 0); assert.equal(entry.stats.sends, 0);
  }
});
test("overlap prevents duplicate reads; stop prevents later refresh", async () => {
  const {client, api, stats} = fake();
  const service = new WeeklyDropService(config, "345678", client, api);
  const outcomes = await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(outcomes[1], "already-running");
  assert.equal(stats.currentReads, 1);
  service.stop(); assert.equal(await service.refresh(), "stopped"); assert.equal(stats.currentReads, 1);
});

test("manual refresh reports actual outcomes and never creates a board", async () => {
  const {client, api, stats} = fake();
  const service = new WeeklyDropService(config, "345678", client, api, () => stats.now);
  assert.equal(await service.refresh(), "unchanged");
  stats.now += FIVE_MINUTES_MS;
  assert.equal(await service.refresh(), "refreshed");
  stats.failResults = true;
  assert.equal(await service.refresh(), "partial");
  stats.failRead = true;
  assert.equal(await service.refresh(), "failed");
  stats.failRead = stats.failResults = false;
  stats.failEdit = true;
  stats.now += FIVE_MINUTES_MS;
  assert.equal(await service.refresh(), "failed");
  const bootstrap = new WeeklyDropService({ ...config, bootstrap: true, messageId: undefined }, "345678", client, api);
  const reads = stats.currentReads;
  assert.equal(await bootstrap.refresh(), "not-configured");
  assert.equal(stats.currentReads, reads);
  assert.equal(stats.sends, 0);
});
