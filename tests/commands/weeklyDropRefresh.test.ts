import assert from "node:assert/strict";
import test from "node:test";
import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from "discord.js";
import { handleWeeklyDropRefreshCommand, type WeeklyDropRefreshTarget } from "../../src/commands/weeklyDropRefresh";
import type { WeeklyDropRefreshResult } from "../../src/weeklyDrop/service";

function fake(guildId: string | null = "123456", permissions = [PermissionFlagsBits.ManageGuild]) {
  const replies: any[] = [], defers: any[] = [], edits: any[] = [];
  const interaction = {
    commandName: "weekly-drop-refresh", guildId, channelId: "987654",
    memberPermissions: { has: (p: bigint) => permissions.includes(p) },
    reply: async (p: unknown) => { replies.push(p); },
    deferReply: async (p: unknown) => { defers.push(p); },
    editReply: async (p: unknown) => { edits.push(p); }
  } as unknown as ChatInputCommandInteraction;
  return { interaction, replies, defers, edits };
}

test("rejects wrong guild, DM and unauthorized members before refresh", async () => {
  for (const ctx of [fake("999999"), fake(null), fake("123456", [])]) {
    await handleWeeklyDropRefreshCommand(ctx.interaction, "123456", { refresh: async () => { throw new Error("must not run"); } });
    assert.equal(ctx.replies[0].flags, MessageFlags.Ephemeral);
    assert.equal(ctx.defers.length, 0);
  }
});

test("reports every refresh outcome ephemerally from any guild channel", async () => {
  const cases: [WeeklyDropRefreshResult, RegExp][] = [
    ["refreshed", /board refreshed/], ["unchanged", /up to date/],
    ["partial", /partially succeeded/], ["already-running", /already in progress/],
    ["not-configured", /not configured/], ["stopped", /stopped/], ["failed", /failed/]
  ];
  for (const permission of [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.Administrator]) {
    for (const [result, expected] of cases) {
      const ctx = fake("123456", [permission]);
      await handleWeeklyDropRefreshCommand(ctx.interaction, "123456", { refresh: async () => result });
      assert.deepEqual(ctx.defers, [{ flags: MessageFlags.Ephemeral }]);
      assert.match(ctx.edits[0].content, expected);
    }
  }
});

test("reports disabled and invalid configuration without deferring", async () => {
  for (const target of ["disabled", "invalid"] as const satisfies readonly WeeklyDropRefreshTarget[]) {
    const ctx = fake();
    await handleWeeklyDropRefreshCommand(ctx.interaction, "123456", target);
    assert.equal(ctx.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(ctx.replies[0].content, new RegExp(target));
    assert.equal(ctx.defers.length, 0);
  }
});
