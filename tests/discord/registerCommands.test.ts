import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { buildWeeklyDropRefreshCommand } from "../../src/commands/weeklyDropRefresh";
import { PermissionFlagsBits } from "discord.js";
import { buildCmCommand } from "../../src/commands/cm";
import { buildRefreshLeaderboardCommand } from "../../src/commands/refreshLeaderboard";

test("refresh leaderboard registration JSON matches the frozen legacy command fixture", () => {
  const expected = JSON.parse(
    readFileSync(join(process.cwd(), "tests/fixtures/refresh-command.json"), "utf8")
  );
  assert.deepEqual(JSON.parse(JSON.stringify(buildRefreshLeaderboardCommand())), expected);
});

test("CM admin command registers direct mutation and existing admin surfaces", () => {
  const command = buildCmCommand().toJSON();
  assert.equal(command.name, "cm");
  assert.deepEqual(
    command.options?.map((option) => option.name),
    ["user", "order", "aura", "balance", "refund", "ticket-allow"]
  );
  const user = command.options?.[0] as { options?: { name: string; required?: boolean; type?: number }[] };
  const aura = command.options?.[2] as { options?: { name: string; required?: boolean; type?: number }[] };
  const balance = command.options?.[3] as { options?: { name: string; required?: boolean; type?: number }[] };
  const refund = command.options?.[4] as { options?: { name: string; required?: boolean; type?: number }[] };
  const ticketAllow = command.options?.[5] as { options?: unknown[] };

  assert.deepEqual(user.options?.map((option) => [option.name, option.required, option.type]), [
    ["email", false, 3],
    ["discord_user", false, 6]
  ]);
  assert.deepEqual(aura.options?.map((option) => [option.name, option.required, option.type]), [
    ["amount", true, 3],
    ["email", false, 3],
    ["discord_user", false, 6],
    ["reason", false, 3]
  ]);
  assert.deepEqual(balance.options?.map((option) => [option.name, option.required, option.type]), [
    ["amount", true, 3],
    ["email", false, 3],
    ["discord_user", false, 6],
    ["reason", false, 3]
  ]);
  assert.deepEqual(refund.options?.map((option) => [option.name, option.required, option.type]), [
    ["reference", true, 3],
    ["reason", false, 3]
  ]);
  assert.deepEqual(ticketAllow.options, []);
});

test("Weekly Drop refresh registration is staff-only and parameterless", () => {
  const command = buildWeeklyDropRefreshCommand();
  assert.equal(command.name, "weekly-drop-refresh");
  assert.equal(command.default_member_permissions, PermissionFlagsBits.ManageGuild.toString());
  assert.deepEqual(command.options ?? [], []);
  const registration = readFileSync(join(process.cwd(), "src/discord/registerCommands.ts"), "utf8");
  assert.match(registration, /\[buildRefreshLeaderboardCommand\(\), buildCmCommand\(\), buildWeeklyDropRefreshCommand\(\)\]/);
});
