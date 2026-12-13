export const WEEKLY_DROP_PRODUCTION_ORIGIN = "https://cheaters.market";
export const WEEKLY_DROP_STAGING_ORIGIN = "https://cheaters-market-dprh50y37-joes-projects-950642e6.vercel.app";

export type WeeklyDropTransport = { origin: string; bypassSecret?: string };
export type WeeklyDropConfig = {
  channelId: string;
  messageId?: string;
  bootstrap: boolean;
  transport: WeeklyDropTransport;
};
function flag(value: string | undefined): boolean {
  if (!value?.trim() || value.trim() === "false") return false;
  if (value.trim() === "true") return true;
  throw new Error("Invalid Weekly Drop boolean configuration");
}
export function loadWeeklyDropConfig(env: NodeJS.ProcessEnv = process.env): WeeklyDropConfig | null {
  if (!flag(env.DISCORD_WEEKLY_DROP_ENABLED)) return null;
  const channelId = env.DISCORD_WEEKLY_DROP_CHANNEL_ID?.trim() ?? "";
  const messageId = env.DISCORD_WEEKLY_DROP_MESSAGE_ID?.trim() || undefined;
  const bootstrap = flag(env.DISCORD_WEEKLY_DROP_BOOTSTRAP);
  if (!/^\d{5,32}$/.test(channelId) || (messageId && !/^\d{5,32}$/.test(messageId))) {
    throw new Error("Invalid Weekly Drop Discord IDs");
  }
  if (bootstrap === Boolean(messageId)) {
    throw new Error("Weekly Drop requires either a message ID or explicit bootstrap, not both");
  }
  const origin = env.CM_WEEKLY_DROP_API_ORIGIN?.trim() || WEEKLY_DROP_PRODUCTION_ORIGIN;
  const bypassSecret = env.CM_WEEKLY_DROP_VERCEL_BYPASS_SECRET?.trim() || undefined;
  if (origin !== WEEKLY_DROP_PRODUCTION_ORIGIN && origin !== WEEKLY_DROP_STAGING_ORIGIN) {
    throw new Error("Unapproved Weekly Drop API origin");
  }
  if (origin === WEEKLY_DROP_STAGING_ORIGIN) {
    if (!bypassSecret || !/^[\x21-\x7e]{1,512}$/.test(bypassSecret)) {
      throw new Error("Missing or invalid Weekly Drop staging bypass");
    }
  } else if (bypassSecret) {
    throw new Error("Remove Weekly Drop staging bypass for production");
  }
  return { channelId, messageId, bootstrap, transport: { origin, bypassSecret } };
}
