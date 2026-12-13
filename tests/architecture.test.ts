import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

const sourceText = sourceFiles(join(process.cwd(), "src"))
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");
const aiSupportSourceText = [
  ...sourceFiles(join(process.cwd(), "src", "ai")),
  join(process.cwd(), "src", "discord", "supportAi.ts")
].map((file) => readFileSync(file, "utf8")).join("\n");
const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};

test("root production code contains no direct database client or credentials", () => {
  assert.equal(Object.hasOwn(packageJson.dependencies, "@supabase/supabase-js"), false);
  assert.equal(sourceText.includes("@supabase/supabase-js"), false);
  assert.equal(sourceText.includes("SUPABASE_"), false);
});

test("root production code contains no obsolete API path or support command", () => {
  assert.equal(sourceText.includes("/api/internal/discord-bot/"), false);
  assert.equal(sourceText.includes("cm-support"), false);
});

test("root production code never imports or executes the legacy archive", () => {
  assert.equal(/(?:from|require\()\s*["'][^"']*legacy[\\/]/.test(sourceText), false);
});

test("API client exposes only explicitly approved bot operations", () => {
  for (const path of [
    "/api/internal/integrations/v1/weekly-drop/current",
    "/api/internal/integrations/v1/weekly-drop/results",
    "/api/internal/integrations/v1/aura/leaderboards",
    "/api/internal/integrations/v1/aura/lookup",
    "/api/internal/integrations/v1/users/overview",
    "/api/internal/integrations/v1/support/tickets/access",
    "/api/internal/integrations/v1/support/tickets/verify",
    "/api/internal/integrations/v1/support/tickets/override",
    "/api/internal/integrations/v1/orders/details",
    "/api/internal/integrations/v1/orders/fulfillment",
    "/api/internal/integrations/v1/purchase-intents/lookup",
    "/api/internal/integrations/v1/purchase-intents/process",
    "/api/internal/integrations/v1/orders/refund/preview",
    "/api/internal/integrations/v1/orders/refund/execute",
    "/api/internal/integrations/v1/users/aura/adjust",
    "/api/internal/integrations/v1/users/wallet/adjust"
  ]) {
    assert.equal(sourceText.includes(path), true, `missing approved path ${path}`);
  }

  for (const forbidden of [
    "/api/internal/integrations/v1/orders/fulfillment/manual",
    "internal_integration_adjust_aura_balance",
    "internal_integration_adjust_wallet_balance"
  ]) {
    assert.equal(sourceText.includes(forbidden), false, `unexpected forbidden path or DB primitive ${forbidden}`);
  }
});

test("AI support is planner-only and cannot reach mutation methods", () => {
  for (const forbidden of [
    "previewOrderRefund(",
    "executeOrderRefund(",
    "executeAuraAdjustment(",
    "executeWalletAdjustment(",
    "processPurchaseIntent(",
    "overrideSupportTicketAccess("
  ]) {
    assert.equal(aiSupportSourceText.includes(forbidden), false, `AI support references mutation method ${forbidden}`);
  }
  assert.equal(aiSupportSourceText.includes("catalog.current.read"), false);
  assert.equal(aiSupportSourceText.includes("@supabase/supabase-js"), false);
});

test("ticket gate persists only through the closed Internal Integrations API", () => {
  const ticketGate = readFileSync(
    join(process.cwd(), "src", "discord", "ticketLinkGate.ts"),
    "utf8"
  );
  assert.equal(ticketGate.includes("@supabase/supabase-js"), false);
  assert.equal(ticketGate.includes("SUPABASE_"), false);
  assert.equal(ticketGate.includes(".from("), false);
  assert.equal(ticketGate.includes(".rpc("), false);
  assert.equal(ticketGate.includes("readSupportTicketAccess("), true);
  assert.equal(ticketGate.includes("verifySupportTicketAccess("), true);
  assert.equal(ticketGate.includes("overrideSupportTicketAccess("), true);
  assert.equal(ticketGate.includes("authorizeAdminInteraction("), true);
});

test("hosted AI integrations use approved hosts and never import private transcript tooling", () => {
  assert.equal(sourceText.includes("https://api.groq.com"), true);
  assert.equal(sourceText.includes("https://openrouter.ai"), true);
  assert.equal(sourceText.includes("tools/ticket-transcript-exporter"), false);
  assert.equal(sourceText.includes("CM-Ticket-Transcripts"), false);
  assert.equal(sourceText.includes("runtime-kb"), false);
});

test("customer-facing AI is guarded by default-off flag plus exact guild and explicit surface allowlists", () => {
  assert.equal(sourceText.includes("AI_SUPPORT_ENABLED"), true);
  assert.equal(sourceText.includes("AI_SUPPORT_SHADOW_ENABLED"), true);
  assert.equal(sourceText.includes("AI_SUPPORT_CHANNEL_IDS"), true);
  assert.equal(sourceText.includes("AI_SUPPORT_CATEGORY_IDS"), true);
  assert.equal(sourceText.includes("config.aiSupport.enabled"), true);
  assert.equal(sourceText.includes("message.guildId !== config.discordGuildId"), true);
  assert.equal(sourceText.includes("config.aiSupport.channelIds.includes"), true);
  assert.equal(sourceText.includes("config.aiSupport.categoryIds.includes"), true);
});

test("admin authorization is guild-wide and cannot rely on Discord roles alone", () => {
  assert.equal(sourceText.includes("BOT_ADMIN_USER_IDS"), true);
  assert.equal(sourceText.includes("botAdminUserIds.includes"), true);
  assert.equal(sourceText.includes("BOT_ADMIN_COMMAND_CHANNEL_ID"), false);
  assert.equal(sourceText.includes("botAdminCommandChannelId"), false);
});

test("leaderboard startup cannot shut down the whole Discord runtime", () => {
  const indexSource = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  const readyStart = indexSource.indexOf("discordClient.once(Events.ClientReady");
  const readyEnd = indexSource.indexOf("discordClient.on(Events.MessageCreate", readyStart);
  assert.ok(readyStart >= 0 && readyEnd > readyStart);
  const readyBlock = indexSource.slice(readyStart, readyEnd);
  assert.equal(readyBlock.includes("shutdown(0)"), false);
  assert.equal(readyBlock.includes("shutdown(1)"), false);
  assert.equal(readyBlock.includes("bot remains online"), true);
});

test("environment example contains only the approved root variable surface", () => {
  const names = readFileSync(join(process.cwd(), ".env.example"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.includes("="))
    .map((line) => line.slice(0, line.indexOf("=")));
  assert.deepEqual(names, [
    "DISCORD_BOT_TOKEN",
    "DISCORD_CLIENT_ID",
    "DISCORD_GUILD_ID",
    "DISCORD_LEADERBOARD_CHANNEL_ID",
    "DISCORD_COMMAND_CHANNEL_ID",
    "DISCORD_AURA_COMMAND_BLOCKED_CHANNEL_ID",
    "DISCORD_LEADERBOARD_MESSAGE_ID",
    "BOT_ADMIN_USER_IDS",
    "BOT_AUDIT_LOG_CHANNEL_ID",
    "CM_INTERNAL_INTEGRATIONS_API_ORIGIN",
    "CM_INTERNAL_INTEGRATIONS_API_CLIENT_ID",
    "CM_INTERNAL_INTEGRATIONS_API_KEY_ID",
    "CM_INTERNAL_INTEGRATIONS_API_HMAC_SECRET_BASE64",
    "CM_INTERNAL_INTEGRATIONS_API_TIMEOUT_MS",
    "AI_SUPPORT_ENABLED",
    "AI_SUPPORT_SHADOW_ENABLED",
    "AI_SUPPORT_SHADOW_COHORT_DIR",
    "AI_SUPPORT_SHADOW_PSEUDONYM_SECRET_BASE64",
    "AI_SUPPORT_CHANNEL_IDS",
    "AI_SUPPORT_CATEGORY_IDS",
    "GROQ_API_KEY",
    "GROQ_MODEL",
    "GROQ_REASONING_EFFORT",
    "OPENROUTER_API_KEY",
    "OPENROUTER_MODEL",
    "OPENROUTER_DATA_COLLECTION",
    "DISCORD_WEEKLY_DROP_ENABLED",
    "DISCORD_WEEKLY_DROP_CHANNEL_ID",
    "DISCORD_WEEKLY_DROP_MESSAGE_ID",
    "DISCORD_WEEKLY_DROP_BOOTSTRAP",
    "CM_WEEKLY_DROP_API_ORIGIN",
    "CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET"
  ]);
});
