import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags,
  SeparatorBuilder, TextDisplayBuilder
} from "discord.js";
import type { WeeklyDropCurrent, WeeklyDropResults } from "../api/weeklyDrop";
import { escapeDiscordText } from "../discord/presentation";

export const WEEKLY_DROP_BOARD_HEADING = "## CHEATER'S MARKET · WEEKLY DROP";
const money = (cents: number) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0
}).format(cents / 100);
const time = (iso: string, style: "F" | "R") => "<t:" + Math.floor(Date.parse(iso) / 1000) + ":" + style + ">";
const position = ["First draw", "Second draw", "Third draw"];
function weekLabel(weekStart: string): string {
  const start = new Date(weekStart + "T00:00:00Z");
  const end = new Date(start.getTime() + 6 * 86400000);
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return fmt.format(start) + " – " + fmt.format(end) + " (UTC)";
}
export function buildWeeklyDropBoard(current: WeeklyDropCurrent | null, results: WeeklyDropResults | null) {
  const board = new ContainerBuilder().setAccentColor(0x22c55e);
  const add = (content: string) => { board.addTextDisplayComponents(new TextDisplayBuilder().setContent(content)); };
  const divide = () => { board.addSeparatorComponents(new SeparatorBuilder().setDivider(true)); };
  add(WEEKLY_DROP_BOARD_HEADING);
  if (!current) {
    add("**Current giveaway temporarily unavailable.**\nCheck the website for the latest information.");
  } else {
    if (current.rules && (current.state === "open" || current.state === "upcoming")) {
      add("# " + money(current.rules.poolCents) + " in Store Credit");
    }
    if (current.state === "open") {
      add("**Entries are open**\nUp to three winners this week.");
    } else if (current.state === "upcoming") {
      add("**Upcoming giveaway**\n" + (current.nextStart ? "Opens " + time(current.nextStart, "F") + " · " + time(current.nextStart, "R") : "Opening time to be announced."));
    } else if (current.state === "paused") {
      add("**Weekly Drop is temporarily paused.**\nEntries and draw processing are suspended.");
    } else {
      add("**No giveaway is currently scheduled.**");
    }
    if (current.rules && (current.state === "open" || current.state === "upcoming")) {
      divide();
      add("**Prize breakdown**\n" + current.rules.prizeCents.map((amount, i) =>
        position[i] + " — **" + money(amount) + "**").join("\n"));
    }
    if (current.state === "open") {
      divide();
      const timing = current.period ? "Entries close: " + time(current.period.endsAt, "F") + " · " + time(current.period.endsAt, "R") +
        "\nDraw eligible from: " + time(current.period.drawAfter, "F") : "Schedule temporarily unavailable.";
      const eligibility = current.rules ? "\nEarn one ticket per eligible " + money(current.rules.centsPerTicket) +
        " spent, up to " + current.rules.ticketCap + " tickets each week. Any positive eligible spend earns at least one ticket." : "";
      add("**This week's drop**\n" + timing + eligibility);
      if (current.spotlight.length) {
        divide();
        add("**Community spotlight**\n" + current.spotlight.map(n => escapeDiscordText(n)).join(" · ") +
          "\n-# A rotating selection of participants, in no particular order.");
      }
    }
  }
  divide();
  if (!results) {
    add("**Latest results temporarily unavailable.**");
  } else if (!results.result) {
    add("**Latest winners**\nNo results have been published yet.");
  } else {
    const result = results.result;
    const label = weekLabel(result.weekStart);
    if (result.status !== "complete") {
      const status = { reconciling: "Eligibility reconciliation underway.", draw_pending: "Draw awaiting processing.",
        awarding: "Awards are being processed." }[result.status];
      add("**Latest results**\n" + label + "\n" + status);
    } else {
      const awards = [...result.awards].sort((a, b) => a.drawPosition - b.drawPosition);
      const lines = awards.map(a => position[a.drawPosition - 1] + " — **" +
        (a.winnerName === null ? "Anonymous" : escapeDiscordText(a.winnerName)) + "** · " +
        money(a.prizeCents) + (a.winnerTickets === null ? "" : " · " + a.winnerTickets + (a.winnerTickets === 1 ? " ticket" : " tickets")));
      if (!awards.length) lines.push("No prizes were awarded.");
      else if (awards.length < 3) lines.push("-# " + (3 - awards.length) + " unawarded draw position(s).");
      add("**Latest winners**\n" + label + "\n" + lines.join("\n"));
    }
  }
  divide();
  const links = new ActionRowBuilder<ButtonBuilder>();
  if (current && current.state !== "paused") {
    links.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View my entries").setURL(current.websiteUrl));
  }
  if (results) links.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View results").setURL(results.websiteUrl));
  if (links.components.length) board.addActionRowComponents(links);
  add("-# Automatically updated every 5 minutes · All prizes in USD");
  return { flags: MessageFlags.IsComponentsV2 as const, components: [board] };
}
