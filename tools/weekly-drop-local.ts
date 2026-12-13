import "dotenv/config";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { InternalApiClient } from "../src/api/client";
import { loadConfig } from "../src/config/env";
import { loadWeeklyDropConfig, WEEKLY_DROP_STAGING_ORIGIN } from "../src/config/weeklyDrop";
import { WeeklyDropService } from "../src/weeklyDrop/service";

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode !== "api" && mode !== "board") {
    throw new Error("Specify api or board");
  }
  const app = loadConfig();
  const config = loadWeeklyDropConfig();
  if (!config || config.transport.origin !== WEEKLY_DROP_STAGING_ORIGIN) {
    throw new Error("Local runner requires enabled Weekly Drop and the approved staging origin");
  }
  const api = new InternalApiClient(app.internalApi, undefined, config.transport);
  if (mode === "api") {
    const [current, results] = await Promise.all([api.fetchWeeklyDropCurrent(), api.fetchWeeklyDropResults()]);
    console.log("Weekly Drop staged API reads succeeded", {
      state: current.state, resultStatus: results.result?.status ?? null
    });
    return;
  }
  // No command registration, message handlers, ticket reconciliation, AI, or Aura scheduler.
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const service = new WeeklyDropService(config, app.discordGuildId, client, api);
  const stop = () => { service.stop(); client.destroy(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const ready = new Promise<void>((resolve, reject) => {
    client.once(Events.ClientReady, () => {
      void service.start().then(resolve, reject);
    });
  });
  try {
    await client.login(app.discordBotToken);
    await ready;
    if (config.bootstrap) stop();
  } catch (error) {
    stop();
    throw error;
  }
}
void main().catch(() => {
  console.error("Weekly Drop local runner failed; inspect configuration, permissions and sanitized logs");
  process.exitCode = 1;
});
