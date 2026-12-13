import { z } from "zod";

export const WEEKLY_DROP_CURRENT_PATH = "/api/internal/integrations/v1/weekly-drop/current";
export const WEEKLY_DROP_RESULTS_PATH = "/api/internal/integrations/v1/weekly-drop/results";

function isMonday(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
    date.getUTCDay() === 1;
}
const week = z.string().refine(isMonday);
const utc = z.iso.datetime();
const cents = z.number().int().positive();
const name = z.string().regex(/^[A-Za-z0-9_.]{2,32}$/);
const period = z.object({ weekStart: week, startsAt: utc, endsAt: utc, drawAfter: utc }).strict();
const rules = z.object({
  currency: z.literal("USD"), prizeType: z.literal("store_credit"),
  prizeCents: z.tuple([cents, cents, cents]), poolCents: cents,
  centsPerTicket: cents, ticketCap: z.number().int().positive()
}).strict();
const award = z.object({
  drawPosition: z.number().int().min(1).max(3), prizeCents: cents,
  winnerName: name.nullable(), winnerTickets: z.number().int().positive().nullable()
}).strict();
function isPublicLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://cheaters.market" && !url.username && !url.password &&
      url.pathname === "/weekly-drop" && !url.search && (url.hash === "" || url.hash === "#results");
  } catch { return false; }
}
const websiteUrl = z.string().url().refine(isPublicLink);
export const weeklyDropCurrentRequest = z.object({}).strict();
export const weeklyDropResultsRequest = z.object({ weekStart: week.optional() }).strict();
export const weeklyDropCurrentResponse = z.object({
  state: z.enum(["open", "upcoming", "inactive", "paused"]),
  period: period.nullable(), rules: rules.nullable(), nextStart: utc.nullable(),
  spotlight: z.array(name).max(3), websiteUrl
}).strict().refine(value => value.state !== "paused" ||
  (value.nextStart === null && value.spotlight.length === 0));
export const weeklyDropResultsResponse = z.object({
  result: z.object({
    weekStart: week, status: z.enum(["reconciling", "draw_pending", "awarding", "complete"]),
    awards: z.array(award).max(3)
  }).strict().refine(value => (value.status === "complete" || !value.awards.length) &&
    new Set(value.awards.map(item => item.drawPosition)).size === value.awards.length).nullable(),
  websiteUrl
}).strict();
export type WeeklyDropCurrent = z.infer<typeof weeklyDropCurrentResponse>;
export type WeeklyDropResults = z.infer<typeof weeklyDropResultsResponse>;
