import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType, type Client } from "discord.js";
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
const results = weeklyDropResultsResponse.parse({ result: null, websiteUrl: "https://cheaters.market/weekly-drop#results" });
const config: WeeklyDropConfig = { channelId: "123456", messageId: "234567", bootstrap: false,
  transport: { origin: "https://cheaters.market" } };
function fake(guildId = "345678", authorId = "456789") {
  const stats = { edits: 0, sends: 0, failRead: false, currentReads: 0, last: "" };
  const message = {
    id: "234567", author: { id: authorId }, components: buildWeeklyDropBoard(current, results).components,
    edit: async (payload: { components: ReturnType<typeof buildWeeklyDropBoard>["components"]; allowedMentions: unknown }) => {
      stats.edits++; message.components = payload.components;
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
  }, fetchWeeklyDropResults: async () => results };
  return { client, api, stats };
}
test("refresh deduplicates identical content and removes stale spotlight on failure", async () => {
  const {client, api, stats} = fake();
  const service = new WeeklyDropService(config, "345678", client, api);
  await service.refresh(); assert.equal(stats.edits, 0);
  stats.failRead = true;
  await service.refresh(); assert.equal(stats.edits, 1);
  assert.doesNotMatch(stats.last, /fictional/); assert.match(stats.last, /temporarily unavailable/);
  await service.refresh(); assert.equal(stats.edits, 1);
  stats.failRead = false; await service.refresh(); assert.equal(stats.edits, 2);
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
  await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(stats.currentReads, 1);
  service.stop(); await service.refresh(); assert.equal(stats.currentReads, 1);
});
