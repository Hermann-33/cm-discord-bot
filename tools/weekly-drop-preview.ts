import {
  ActionRowBuilder, ButtonBuilder, ChannelType, ComponentType, DiscordAPIError,
  MessageFlags, OverwriteType, PermissionFlagsBits, REST, Routes, TextDisplayBuilder,
  type APIChannel, type APIMessage, type APIUser
} from "discord.js";
import { config as loadDotEnv } from "dotenv";
import { weeklyDropCurrentResponse, weeklyDropResultsResponse } from "../src/api/weeklyDrop";
import { safeAllowedMentions } from "../src/discord/safeMessages";
import { buildWeeklyDropBoard, isWeeklyDropBoardHeading } from "../src/weeklyDrop/format";

const TEST_GUILD_ID = "1375025904996061277";
const TEST_CHANNEL_ID = "1580799891930620025";
const TEST_MESSAGE_ID = "1580802080162058301";
const WEBSITE_URL = "https://cheaters.market/weekly-drop";
const DISABLED_LINK_URL = "https://example.invalid/weekly-drop";
const DAY_MS = 86_400_000;

const giveawayScenarios = ["active", "upcoming", "inactive", "paused"] as const;
const resultScenarios = ["none", "pending", "completed", "anonymous", "unawarded", "no-awards"] as const;
type GiveawayScenario = typeof giveawayScenarios[number];
type ResultScenario = typeof resultScenarios[number];

const usage = `Usage: npm run weekly-drop:preview -- <${giveawayScenarios.join("|")}> [${resultScenarios.join("|")}] [--enable-links]`;

export function buildPreviewPayload(giveaway: GiveawayScenario, results: ResultScenario, now = new Date(), enableLinks = false) {
  const monday = new Date(now);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const date = (offset: number) => new Date(monday.getTime() + offset * DAY_MS).toISOString();
  const week = (offset: number) => date(offset).slice(0, 10);

  const current = weeklyDropCurrentResponse.parse({
    state: giveaway === "active" ? "open" : giveaway,
    period: giveaway === "active" || giveaway === "paused" ? {
      weekStart: week(0), startsAt: date(0), endsAt: date(7), drawAfter: date(8)
    } : null,
    rules: giveaway === "inactive" ? null : {
      currency: "USD", prizeType: "store_credit", prizeCents: [4000, 2000, 1000],
      poolCents: 7000, centsPerTicket: 200, ticketCap: 25
    },
    nextStart: giveaway === "upcoming" ? date(7) : null,
    spotlight: giveaway === "active" ? ["SampleFox", "ExampleComet", "DemoFern"] : [],
    websiteUrl: WEBSITE_URL
  });

  const namedAwards = [
    { drawPosition: 1, prizeCents: 4000, winnerName: "SampleOrbit", winnerTickets: 15 },
    { drawPosition: 2, prizeCents: 2000, winnerName: "ExampleTide", winnerTickets: 7 },
    { drawPosition: 3, prizeCents: 1000, winnerName: "DemoMaple", winnerTickets: 1 }
  ];
  const awardsByScenario = {
    none: [],
    pending: [],
    completed: namedAwards,
    anonymous: [{ ...namedAwards[0], winnerName: null, winnerTickets: null }, ...namedAwards.slice(1)],
    unawarded: namedAwards.slice(0, 2),
    "no-awards": []
  };
  const historical = weeklyDropResultsResponse.parse({
    result: results === "none" ? null : {
      weekStart: week(-7),
      status: results === "pending" ? "draw_pending" : "complete",
      awards: awardsByScenario[results]
    },
    websiteUrl: `${WEBSITE_URL}#results`
  });

  const { flags, components } = buildWeeklyDropBoard(current, historical, Math.floor(now.getTime() / 1000), now);
  const [board, footer] = components;
  board.spliceComponents(0, 0, new TextDisplayBuilder().setContent("**TEST PREVIEW** · Fictional data"));
  if (!enableLinks) {
    for (const row of board.components) {
      if (!(row instanceof ActionRowBuilder)) continue;
      for (const button of row.components) {
        if (button instanceof ButtonBuilder) button.setURL(DISABLED_LINK_URL).setDisabled(true);
      }
    }
  }

  const { repliedUser, ...mentions } = safeAllowedMentions;
  return {
    flags,
    components: [board.toJSON(), footer.toJSON()],
    allowed_mentions: { ...mentions, replied_user: repliedUser }
  };
}

class PreviewError extends Error {}

export async function publishPreview(
  discord: Pick<REST, "get" | "patch">,
  giveaway: GiveawayScenario,
  results: ResultScenario,
  enableLinks = false
): Promise<void> {
  const payload = buildPreviewPayload(giveaway, results, new Date(), enableLinks);
  const channel = await discord.get(Routes.channel(TEST_CHANNEL_ID)) as APIChannel;
  if (channel.id !== TEST_CHANNEL_ID || channel.type !== ChannelType.GuildText || channel.guild_id !== TEST_GUILD_ID) {
    throw new PreviewError("The configured preview channel did not match the private test target.");
  }
  const everyone = channel.permission_overwrites?.find(entry =>
    entry.type === OverwriteType.Role && entry.id === TEST_GUILD_ID
  );
  if (!everyone || (BigInt(everyone.deny) & PermissionFlagsBits.ViewChannel) === 0n ||
      (BigInt(everyone.allow) & PermissionFlagsBits.ViewChannel) !== 0n) {
    throw new PreviewError("The preview channel must deny View Channel to @everyone.");
  }

  const messageRoute = Routes.channelMessage(TEST_CHANNEL_ID, TEST_MESSAGE_ID);
  const [user, message] = await Promise.all([
    discord.get(Routes.user()) as Promise<APIUser>,
    discord.get(messageRoute) as Promise<APIMessage>
  ]);
  const hasBoardMarker = message.components?.some(component =>
    component.type === ComponentType.Container && component.components.some(part =>
      part.type === ComponentType.TextDisplay && isWeeklyDropBoardHeading(part.content)
    )
  );
  if (message.id !== TEST_MESSAGE_ID || message.channel_id !== TEST_CHANNEL_ID || !user.bot ||
      message.author.id !== user.id || !((message.flags ?? 0) & MessageFlags.IsComponentsV2) || !hasBoardMarker) {
    throw new PreviewError("The existing message is not the expected bot-owned Weekly Drop board.");
  }

  await discord.patch(messageRoute, { body: payload });
}

async function main(args: string[]): Promise<void> {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  const enableLinks = args.at(-1) === "--enable-links";
  const scenarios = enableLinks ? args.slice(0, -1) : args;
  const [requestedGiveaway, requestedResults = "none"] = scenarios;
  const giveaway = giveawayScenarios.find(value => value === requestedGiveaway);
  const results = resultScenarios.find(value => value === requestedResults);
  if (!giveaway || !results || scenarios.length > 2) throw new PreviewError(usage);

  loadDotEnv({ quiet: true });
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) throw new PreviewError("DISCORD_BOT_TOKEN is required for the local preview.");
  const discord = new REST({ version: "10", timeout: 10_000, retries: 0 }).setToken(token);
  await publishPreview(discord, giveaway, results, enableLinks);
  console.log(`Weekly Drop TEST PREVIEW updated (${giveaway}, ${results}) in channel ${TEST_CHANNEL_ID}, message ${TEST_MESSAGE_ID}.`);
}

if (require.main === module) {
  void main(process.argv.slice(2)).catch((error: unknown) => {
    if (error instanceof PreviewError) console.error(error.message);
    else if (error instanceof DiscordAPIError) console.error(`Discord rejected the preview request (HTTP ${error.status}).`);
    else console.error("Weekly Drop preview failed. Check Discord connectivity and bot permissions.");
    process.exitCode = 1;
  });
}
