import assert from "node:assert/strict";
import test from "node:test";
import { ButtonStyle, ChannelType, ComponentType, MessageFlags, OverwriteType, PermissionFlagsBits,
  type APIMessageTopLevelComponent } from "discord.js";
import { WEEKLY_DROP_BOARD_HEADING } from "../../src/weeklyDrop/format";
import { buildPreviewPayload, publishPreview } from "../../tools/weekly-drop-preview";

const channelRoute = "/channels/1580799891930620025";
const messageRoute = `${channelRoute}/messages/1580802080162058301`;
const now = new Date("2026-12-13T10:00:00Z");

test("renders each synthetic giveaway state with the existing renderer and labels it as a preview", () => {
  for (const [state, expected] of [
    ["active", /PRIZE POOL.*SampleFox/],
    ["upcoming", /🔵 UPCOMING.*Opens <t:/],
    ["inactive", /⚪ INACTIVE.*No giveaway is currently scheduled/],
    ["paused", /🟡 PAUSED.*Entries and draw processing are suspended/]
  ] as const) {
    const payload = buildPreviewPayload(state, "none", now);
    const text = JSON.stringify(payload.components);
    assert.match(text, expected);
    assert.match(text, /No results have been published yet/);
    assert.doesNotMatch(text, /\bLIVE\b|cheaters\.market|<@|@everyone|@here/);
    const [giveaway, footer] = payload.components;
    assert.deepEqual(payload.components.map(component => component.type), [ComponentType.Container, ComponentType.TextDisplay]);
    assert.deepEqual(footer, { type: ComponentType.TextDisplay,
      content: `-# Updated <t:${now.getTime() / 1000}:R> · Refreshes every 5 minutes` });
    assert.ok(giveaway.type === ComponentType.Container);
    assert.deepEqual(giveaway.components[0], {
      type: ComponentType.TextDisplay, content: "**TEST PREVIEW** · Fictional data"
    });
    const buttons = giveaway.components.flatMap(child => child.type === ComponentType.ActionRow ? child.components : []);
    assert.equal(buttons.length, state === "paused" ? 1 : 2);
    assert.ok(buttons.every(button => "disabled" in button && button.disabled && "url" in button &&
      button.url === "https://example.invalid/weekly-drop"));
    if (state === "paused") assert.doesNotMatch(text, /View My Entries/);
  }
});

test("renders pending, named and anonymous winners, and partial or fully unawarded results", () => {
  for (const [scenario, expected] of [
    ["pending", /Draw awaiting processing/],
    ["completed", /SampleOrbit.*ExampleTide.*DemoMaple/],
    ["anonymous", /Anonymous.*ExampleTide/],
    ["unawarded", /1 unawarded draw position/],
    ["no-awards", /No prizes were awarded/]
  ] as const) {
    const text = JSON.stringify(buildPreviewPayload("active", scenario, now).components);
    assert.match(text, expected);
    assert.match(text, /Nov 30.*Dec 6, 2026/);
    if (scenario === "anonymous") assert.doesNotMatch(text, /SampleOrbit|15 tickets/);
  }
});

function mockDiscord() {
  const calls: Array<{ method: "GET" | "PATCH"; route: string; body?: unknown }> = [];
  const guildId = "1375025904996061277";
  const channel = {
    id: "1580799891930620025",
    type: ChannelType.GuildText,
    guild_id: guildId,
    permission_overwrites: [{ id: guildId, type: OverwriteType.Role, allow: "0", deny: String(PermissionFlagsBits.ViewChannel) }]
  };
  const user = { id: "123456", bot: true };
  const components: APIMessageTopLevelComponent[] = [{
    type: ComponentType.Container,
    components: [{ type: ComponentType.TextDisplay, content: `${WEEKLY_DROP_BOARD_HEADING} · 🟢 LIVE` }]
  }];
  const message = {
    id: "1580802080162058301", channel_id: channel.id, flags: Number(MessageFlags.IsComponentsV2),
    author: { id: user.id }, components
  };
  const rest = {
    async get(route: string): Promise<unknown> {
      calls.push({ method: "GET", route });
      if (route === channelRoute) return channel;
      if (route === "/users/@me") return user;
      if (route === messageRoute) return message;
      throw new Error("Unexpected REST route");
    },
    async patch(route: string, options?: { body?: unknown }): Promise<unknown> {
      calls.push({ method: "PATCH", route, body: options?.body });
      message.components = (options?.body as ReturnType<typeof buildPreviewPayload>).components;
      return message;
    }
  };
  return { calls, channel, message, rest };
}

test("only patches the pinned board with mentions suppressed when switching scenarios", async () => {
  const { calls, rest } = mockDiscord();
  await publishPreview(rest, "active", "completed");
  await publishPreview(rest, "paused", "none");
  assert.deepEqual(calls.map(({ method, route }) => `${method} ${route}`), [
    `GET ${channelRoute}`, "GET /users/@me", `GET ${messageRoute}`, `PATCH ${messageRoute}`,
    `GET ${channelRoute}`, "GET /users/@me", `GET ${messageRoute}`, `PATCH ${messageRoute}`
  ]);
  const writes = calls.filter(call => call.method === "PATCH");
  for (const write of writes) {
    const body = write.body as ReturnType<typeof buildPreviewPayload>;
    assert.equal(body.flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(body.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false });
  }
  assert.match(JSON.stringify(writes[0].body), /PRIZE POOL.*Last Week's Winners.*SampleOrbit/);
  assert.match(JSON.stringify(writes[1].body), /🟡 PAUSED.*No results have been published/);
});

test("link opt-in uses only the canonical website URLs while keeping fixtures on the private board", async () => {
  const { calls, rest } = mockDiscord();
  await publishPreview(rest, "active", "completed", true);
  const writes = calls.filter(call => call.method === "PATCH");
  assert.deepEqual(writes.map(call => call.route), [messageRoute]);
  const body = writes[0].body as ReturnType<typeof buildPreviewPayload>;
  const [board] = body.components;
  assert.ok(board.type === ComponentType.Container);
  assert.deepEqual(board.components[0], { type: ComponentType.TextDisplay, content: "**TEST PREVIEW** · Fictional data" });
  const buttons = board.components.flatMap(child => child.type === ComponentType.ActionRow ? child.components : []);
  assert.deepEqual(buttons.map(button => {
    assert.ok(button.type === ComponentType.Button && button.style === ButtonStyle.Link);
    assert.notEqual(button.disabled, true);
    return [button.label, button.url];
  }), [
    ["View My Entries", "https://cheaters.market/weekly-drop"],
    ["View All Results", "https://cheaters.market/weekly-drop#results"]
  ]);
  assert.deepEqual(body.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false });
});

test("refuses a wrong target, public channel, wrong author, or missing board marker before any write", async () => {
  const wrongGuild = mockDiscord();
  wrongGuild.channel.guild_id = "999999";
  const publicChannel = mockDiscord();
  publicChannel.channel.permission_overwrites[0].allow = String(PermissionFlagsBits.ViewChannel);
  const wrongMessage = mockDiscord();
  wrongMessage.message.id = "999999";
  const wrongAuthor = mockDiscord();
  wrongAuthor.message.author.id = "999999";
  const missingMarker = mockDiscord();
  missingMarker.message.components = [];
  for (const entry of [wrongGuild, publicChannel, wrongMessage, wrongAuthor, missingMarker]) {
    await assert.rejects(publishPreview(entry.rest, "inactive", "none"), /preview channel|bot-owned/);
    assert.ok(entry.calls.every(call => call.method === "GET"));
  }
});
