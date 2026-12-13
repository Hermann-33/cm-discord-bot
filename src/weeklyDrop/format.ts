import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, ContainerBuilder, MessageFlags,
  SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, type APIMessageTopLevelComponent
} from "discord.js";
import type { WeeklyDropCurrent, WeeklyDropResults } from "../api/weeklyDrop";
import { escapeDiscordText } from "../discord/presentation";

export const WEEKLY_DROP_BOARD_HEADING = "## CHEATER'S MARKET · WEEKLY DROP";
const DRAW_LABELS = ["FIRST DRAW", "SECOND DRAW", "THIRD DRAW"];
const DRAW_MEDALS = ["🥇", "🥈", "🥉"];
const STATE_DISPLAY = {
  open: { accent: 0x2ecc71, status: null },
  upcoming: { accent: 0x5865f2, status: "🔵 UPCOMING" },
  paused: { accent: 0xf0b232, status: "🟡 PAUSED" },
  inactive: { accent: 0x80848e, status: null }
} satisfies Record<WeeklyDropCurrent["state"], { accent: number; status: string | null }>;
const SPOTLIGHT_NOTE = "Featured participants, not giveaway winners. No ranking.";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => usd.format(cents / 100);
const time = (iso: string, style: "f" | "F" | "R") => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;

export function isWeeklyDropBoardHeading(value: unknown): boolean {
  // Accept existing boards as well as the exact state headers used on new edits.
  return value === WEEKLY_DROP_BOARD_HEADING || value === `${WEEKLY_DROP_BOARD_HEADING} · 🟢 LIVE` ||
    value === `${WEEKLY_DROP_BOARD_HEADING} · ⚪ INACTIVE` ||
    Object.values(STATE_DISPLAY).some(({ status }) => status && value === `${WEEKLY_DROP_BOARD_HEADING} · ${status}`);
}

function previousWeekStart(now: Date): string {
  const monday = new Date(now);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7);
  return monday.toISOString().slice(0, 10);
}

function weekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `${fmt.formatRange(start, end)} (UTC)`;
}

function addText(container: ContainerBuilder, text: string): void {
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

function addDivider(container: ContainerBuilder): void {
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Large));
}

function addLink(container: ContainerBuilder, label: string, url: string): void {
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url)
  ));
}

function addGiveaway(board: ContainerBuilder, current: WeeklyDropCurrent | null): void {
  if (!current) {
    addText(board, "**Current giveaway temporarily unavailable.**");
    return;
  }

  if (current.state === "upcoming") {
    const opens = current.nextStart ? `Opens ${time(current.nextStart, "F")} · ${time(current.nextStart, "R")}`
      : "Opening time to be announced.";
    addText(board, opens);
  } else if (current.state === "paused") {
    addText(board, "Entries and draw processing are suspended.");
  } else if (current.state === "inactive") {
    addText(board, "No giveaway is currently scheduled.");
  }

  const { rules, period } = current;
  if (rules && (current.state === "open" || current.state === "upcoming")) {
    addText(board, `# ${money(rules.poolCents)} PRIZE POOL\nPrizes in CM store credit.`);
    addText(board, rules.prizeCents.map((amount, index) =>
      `${index === 0 ? "#" : "##"} ${DRAW_MEDALS[index]} ${money(amount)}\n-# ${DRAW_LABELS[index]}`
    ).join("\n"));
  }

  if (current.state === "open") {
    addDivider(board);
    addText(board, period ?
      `**⏳ Entries close ${time(period.endsAt, "R")}**\n` +
      `-# Closes: ${time(period.endsAt, "f")}\n-# Earliest draw: ${time(period.drawAfter, "f")}` :
      "Schedule temporarily unavailable.");
    if (rules) {
      addDivider(board);
      const rate = money(rules.centsPerTicket).replace(/\.00$/, "");
      addText(board, `**🎟️ How to enter**\n## ${rate} eligible spend = 1 ticket\nTickets earned automatically.\n` +
        `-# Any eligible spend earns at least 1 ticket.\n-# Maximum ${rules.ticketCap} tickets per person.`);
    }
  }
  if (current.state !== "paused") addLink(board, "View My Entries", current.websiteUrl);
}

function addSpotlight(board: ContainerBuilder, usernames: readonly string[]): void {
  const names = usernames.slice(0, 3).map(username => escapeDiscordText(username));
  addText(board, `**✨ Community Spotlight**\n${names.join(" · ")}\n-# ${SPOTLIGHT_NOTE}`);
}

function addWinners(board: ContainerBuilder, results: WeeklyDropResults | null, now: Date): void {
  const result = results?.result;
  const heading = result?.weekStart === previousWeekStart(now) ?
    (result.status === "complete" ? "Last Week's Winners" : "Last Week's Results") : "Weekly Drop Results";
  const text = [`**🏆 ${heading}**`];
  if (!results) {
    addText(board, `${text[0]}\nResults temporarily unavailable.`);
    return;
  }

  if (!result) {
    text.push("No results have been published yet.");
  } else {
    const completedWithoutAwards = result.status === "complete" && result.awards.length === 0;
    text.push(`-# ${weekLabel(result.weekStart)}${completedWithoutAwards ? " · Draw complete" : ""}`);
    if (result.status !== "complete") {
      const status = { reconciling: "Eligibility reconciliation underway.", draw_pending: "Draw awaiting processing.",
        awarding: "Awards are being processed." }[result.status];
      text.push(status);
    } else {
      const awards = [...result.awards].sort((a, b) => a.drawPosition - b.drawPosition);
      const awardedCents = awards.reduce((total, award) => total + award.prizeCents, 0);
      text.push(`**${money(awardedCents)}** total CM store credit awarded`);
      if (!awards.length) {
        text.push("No prizes were awarded.");
      } else {
        text.push("", awards.map(award => {
          const winner = award.winnerName === null ? "Anonymous" : escapeDiscordText(award.winnerName);
          const tickets = award.winnerTickets === null ? "" :
            `\n-# ${award.winnerTickets} ${award.winnerTickets === 1 ? "ticket" : "tickets"}`;
          return `**${DRAW_MEDALS[award.drawPosition - 1]} ${money(award.prizeCents)} — ${winner}**${tickets}`;
        }).join("\n\n"));
        const unawarded = 3 - awards.length;
        if (unawarded > 0) text.push(`-# ${unawarded} unawarded draw ${unawarded === 1 ? "position" : "positions"}`);
      }
    }
  }
  addText(board, text.join("\n"));
  addLink(board, "View All Results", results.websiteUrl);
}

export function readWeeklyDropTimestamp(lastComponent: APIMessageTopLevelComponent | undefined): number | undefined {
  const footer = lastComponent?.type === ComponentType.Container ? lastComponent.components.at(-1) : lastComponent;
  if (footer?.type !== ComponentType.TextDisplay) return undefined;
  const current = /^-# Updated <t:(\d{1,12}):R> · Refreshes every 5 minutes$/.exec(footer.content);
  const prior = /^-# (?:🔄 Last updated:|Last updated) <t:(\d{1,12}):R>$/.exec(footer.content.split("\n", 1)[0]);
  const unix = current?.[1] ?? prior?.[1];
  return unix === undefined ? undefined : Number(unix);
}

export function buildWeeklyDropBoard(
  current: WeeklyDropCurrent | null,
  results: WeeklyDropResults | null,
  lastUpdatedUnix?: number,
  now = new Date()
) {
  const display = current && STATE_DISPLAY[current.state];
  // Discord supplies spoiler and separator defaults when the message is read back.
  const board = new ContainerBuilder().setAccentColor(display?.accent ?? STATE_DISPLAY.inactive.accent).setSpoiler(false);
  addText(board, display?.status ? `${WEEKLY_DROP_BOARD_HEADING} · ${display.status}` : WEEKLY_DROP_BOARD_HEADING);
  addGiveaway(board, current);
  if (current?.state === "open" && current.spotlight.length) {
    addDivider(board);
    addSpotlight(board, current.spotlight);
  }
  addDivider(board);
  addWinners(board, results, now);
  const updated = lastUpdatedUnix === undefined ? "Update time unavailable" : `Updated <t:${lastUpdatedUnix}:R>`;
  const footer = new TextDisplayBuilder().setContent(`-# ${updated} · Refreshes every 5 minutes`);
  const components: [ContainerBuilder, TextDisplayBuilder] = [board, footer];
  return { flags: MessageFlags.IsComponentsV2 as const, components };
}
