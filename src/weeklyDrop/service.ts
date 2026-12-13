import { ChannelType, type APIMessageTopLevelComponent, type Client, type TextChannel } from "discord.js";
import type { WeeklyDropConfig } from "../config/weeklyDrop";
import type { InternalApiClient } from "../api/client";
import type { WeeklyDropCurrent, WeeklyDropResults } from "../api/weeklyDrop";
import { safeAllowedMentions } from "../discord/safeMessages";
import { logger } from "../logger";
import { buildWeeklyDropBoard, isWeeklyDropBoardHeading, readWeeklyDropTimestamp } from "./format";

type ReadClient = Pick<InternalApiClient, "fetchWeeklyDropCurrent" | "fetchWeeklyDropResults">;
type BoardData = { current: WeeklyDropCurrent | null; results: WeeklyDropResults | null };
const INTERVAL_MS = 300_000;
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key, val]) =>
      key !== "id" && key !== "disabled" && val !== undefined && val !== null)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, normalized(val)]));
  }
  return value;
}
function fingerprint(value: unknown): string { return JSON.stringify(normalized(value)); }
function hasMarker(components: unknown): boolean {
  if (Array.isArray(components)) return components.some(hasMarker);
  if (!components || typeof components !== "object") return false;
  const item = components as { content?: string; components?: unknown };
  return isWeeklyDropBoardHeading(item.content) || hasMarker(item.components);
}
export type WeeklyDropRefreshResult = "refreshed" | "unchanged" | "partial" |
  "already-running" | "not-configured" | "stopped" | "failed";

export class WeeklyDropService {
  private interval?: NodeJS.Timeout;
  private busy = false;
  private stopped = false;
  private started = false;
  constructor(private readonly config: WeeklyDropConfig, private readonly guildId: string,
    private readonly client: Client, private readonly api: ReadClient, private readonly now = Date.now) {}
  private async channel(): Promise<TextChannel> {
    const channel = await this.client.channels.fetch(this.config.channelId);
    if (!channel || channel.type !== ChannelType.GuildText || channel.guildId !== this.guildId) {
      throw new Error("Weekly Drop channel is not a text channel in the configured guild");
    }
    return channel;
  }
  private async readBoard(): Promise<BoardData> {
    const [current, results] = await Promise.allSettled([
      this.api.fetchWeeklyDropCurrent(), this.api.fetchWeeklyDropResults()
    ]);
    if (current.status === "rejected") logger.warn("Weekly Drop current read unavailable");
    if (results.status === "rejected") logger.warn("Weekly Drop results read unavailable");
    return {
      current: current.status === "fulfilled" ? current.value : null,
      results: results.status === "fulfilled" ? results.value : null
    };
  }
  private payload({ current, results }: BoardData, footer?: APIMessageTopLevelComponent) {
    const now = this.now();
    const updated = current && results ? Math.floor(now / 1000) : readWeeklyDropTimestamp(footer);
    return buildWeeklyDropBoard(current, results, updated, new Date(now));
  }
  async start(): Promise<void> {
    if (this.started || this.stopped) return;
    this.started = true;
    if (this.config.bootstrap) {
      // Explicit one-time setup; never starts a refresh loop without a configured ID.
      const channel = await this.channel();
      const recent = await channel.messages.fetch({ limit: 100 });
      const own = recent.filter(message => message.author.id === this.client.user?.id &&
        hasMarker(message.components.map(item => item.toJSON())));
      if (own.size > 1) throw new Error("Multiple Weekly Drop boards; manual reconciliation required");
      const existing = own.first();
      if (existing) {
        logger.info("Weekly Drop existing board found; configure message ID and disable bootstrap", { messageId: existing.id });
        return;
      }
      // Refuse to create if older history could hide an existing board.
      if (recent.size >= 100) throw new Error("Weekly Drop bootstrap needs a clean test channel or configured message ID");
      const payload = this.payload(await this.readBoard());
      if (this.stopped) return;
      const message = await channel.send({ ...payload, allowedMentions: safeAllowedMentions });
      logger.info("Weekly Drop board created; configure message ID and disable bootstrap", { messageId: message.id });
      return;
    }
    await this.refresh();
    if (!this.stopped) this.interval = setInterval(() => { void this.refresh(); }, INTERVAL_MS);
  }
  async refresh(): Promise<WeeklyDropRefreshResult> {
    if (this.stopped) return "stopped";
    if (this.config.bootstrap || !this.config.messageId) return "not-configured";
    if (this.busy) return "already-running";
    this.busy = true;
    try {
      const data = await this.readBoard();
      const channel = await this.channel();
      const message = await channel.messages.fetch({ message: this.config.messageId, force: true });
      const existing = message.components.map(item => item.toJSON());
      if (message.author.id !== this.client.user?.id || !hasMarker(existing)) {
        throw new Error("Weekly Drop target is not the bot-owned board");
      }
      if (this.stopped) return "stopped";
      const payload = this.payload(data, existing.at(-1));
      const changed = fingerprint(existing) !== fingerprint(payload.components.map(item => item.toJSON()));
      if (changed) await message.edit({ ...payload, allowedMentions: safeAllowedMentions });
      if (!data.current && !data.results) return "failed";
      if (!data.current || !data.results) return "partial";
      return changed ? "refreshed" : "unchanged";
    } catch {
      logger.error("Weekly Drop refresh failed; bot remains online; board may be stale");
      return "failed";
    } finally {
      this.busy = false;
    }
  }
  stop(): void {
    this.stopped = true;
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
  }
}
