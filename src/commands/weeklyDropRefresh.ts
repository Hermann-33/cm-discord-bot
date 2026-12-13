import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { safeAllowedMentions } from "../discord/safeMessages";
import { logger } from "../logger";
import type { WeeklyDropService, WeeklyDropRefreshResult } from "../weeklyDrop/service";

export const WEEKLY_DROP_REFRESH_COMMAND_NAME = "weekly-drop-refresh";
export type WeeklyDropRefreshTarget = Pick<WeeklyDropService, "refresh"> | "disabled" | "invalid";

export function buildWeeklyDropRefreshCommand() {
  return new SlashCommandBuilder()
    .setName(WEEKLY_DROP_REFRESH_COMMAND_NAME)
    .setDescription("Force refresh the Weekly Drop board.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON();
}

const responses: Record<WeeklyDropRefreshResult, string> = {
  refreshed: "Weekly Drop board refreshed.",
  unchanged: "Weekly Drop board is already up to date.",
  partial: "Weekly Drop refresh partially succeeded. Some data is unavailable.",
  "already-running": "Weekly Drop refresh already in progress.",
  "not-configured": "Weekly Drop board is not configured for refresh.",
  stopped: "Weekly Drop refresh is unavailable while the service is stopped.",
  failed: "Weekly Drop refresh failed. Check bot logs."
};

export async function handleWeeklyDropRefreshCommand(
  interaction: ChatInputCommandInteraction, guildId: string, target: WeeklyDropRefreshTarget
): Promise<void> {
  if (interaction.commandName !== WEEKLY_DROP_REFRESH_COMMAND_NAME) return;
  const reply = (content: string) => interaction.reply({
    content, flags: MessageFlags.Ephemeral, allowedMentions: safeAllowedMentions
  });
  if (interaction.guildId !== guildId) {
    await reply("This command is not available in this server."); return;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await reply("You do not have permission to refresh the Weekly Drop board."); return;
  }
  if (target === "disabled" || target === "invalid") {
    await reply(target === "disabled" ? "Weekly Drop is currently disabled." : "Weekly Drop configuration is invalid.");
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let result: WeeklyDropRefreshResult;
  try {
    result = await target.refresh();
  } catch {
    logger.error("Weekly Drop manual refresh failed");
    result = "failed";
  }
  await interaction.editReply({ content: responses[result], allowedMentions: safeAllowedMentions });
}
