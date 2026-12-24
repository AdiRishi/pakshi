import type { Question, SubmissionDetail } from "@pakshi/staff";
import type { TFunction } from "i18next";
import { regexes } from "zod/mini";

import { dayOf, momentAt, wallTime, type Clock } from "./clock.ts";

type Answer = SubmissionDetail["answers"][string];

export function capitalize(text: string) {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

export function displayName(id: string) {
  return capitalize(id.replaceAll(/[-_]+/g, " ").trim());
}

export function siteName(project: string) {
  return displayName(project).replaceAll(/ \p{L}/gu, (start) => start.toUpperCase());
}

export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words.at(-1) : undefined;
  return `${words[0]?.charAt(0) ?? ""}${last?.charAt(0) ?? ""}`.toUpperCase();
}

export function isEmail(value: string) {
  return regexes.html5Email.test(value);
}

export function optionLabel(
  labels: Readonly<Record<string, string>> | undefined,
  value: string,
  fallback = value,
) {
  return labels && Object.hasOwn(labels, value) ? (labels[value] ?? fallback) : fallback;
}

/** Shows a calendar day, which is the same everywhere. Other text stays as it is. */
export function formatDate(day: string, locale: string, dateStyle: "full" | "medium" = "medium") {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? day
    : date.toLocaleDateString(locale, { dateStyle, timeZone: "UTC" });
}

/** Without its question, an answer reads exactly as it was stored. */
export function formatAnswer(
  answer: Answer,
  question: Question | undefined,
  locale: string,
  dateStyle: "full" | "medium",
): string {
  if (Array.isArray(answer)) {
    return answer.map((item) => formatAnswer(item, question, locale, dateStyle)).join(", ");
  }
  const text = String(answer);
  if (question?.control === "integer" || question?.control === "number") {
    return Number(answer).toLocaleString(locale, { maximumSignificantDigits: 17 });
  }
  if (question?.control === "choice" || question?.control === "multiChoice") {
    return optionLabel(question.optionLabels, text);
  }
  if (question?.control === "date") {
    return formatDate(text, locale, dateStyle);
  }
  return text;
}

export function isPast(time: number) {
  return time <= Date.now();
}

/** The day of a moment and today's, on the same clock. */
function days(time: number, { timeZone }: Clock) {
  const [day, today] = [dayOf(time, timeZone), dayOf(Date.now(), timeZone)];
  return {
    ago: (Date.parse(today) - Date.parse(day)) / 86_400_000,
    sameYear: day.slice(0, 4) === today.slice(0, 4),
  };
}

export function formatDay(time: number, t: TFunction, clock: Clock) {
  const { ago, sameYear } = days(time, clock);
  if (ago === 0) return t("inbox.today");
  if (ago === 1) return t("inbox.yesterday");
  return new Date(time).toLocaleDateString(clock.locale, {
    weekday: ago < 7 ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: sameYear ? undefined : "numeric",
    timeZone: clock.timeZone,
  });
}

export function formatTime(time: number, { locale, timeZone }: Clock) {
  return new Date(time).toLocaleTimeString(locale, { timeStyle: "short", timeZone });
}

export function formatMoment(
  time: number,
  { locale, timeZone }: Clock,
  dateStyle: "long" | "medium" = "long",
) {
  return new Date(time).toLocaleString(locale, { dateStyle, timeStyle: "short", timeZone });
}

/** Shows the time for today and the date for anything earlier. */
export function formatRecent(time: number, clock: Clock) {
  const { ago, sameYear } = days(time, clock);
  if (ago === 0) return formatTime(time, clock);
  return new Date(time).toLocaleDateString(clock.locale, {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: clock.timeZone,
  });
}

export function formatRelative(time: number, locale: string) {
  const hours = Math.max(1, Math.round((time - Date.now()) / 3_600_000));
  return new Intl.RelativeTimeFormat(locale).format(hours, "hour");
}

/** A datetime-local control carries no zone, so it shows and takes what this clock says. */
export function toLocalInput(instant: string, { timeZone }: Clock) {
  const time = Date.parse(instant);
  return Number.isNaN(time) ? "" : wallTime(time, timeZone).slice(0, 16);
}

export function fromLocalInput(text: string, { timeZone }: Clock) {
  const time = momentAt(text, timeZone);
  return Number.isNaN(time) ? "" : new Date(time).toISOString();
}

/** Names the reader's own time zone unless another one is given. */
export function timeZoneName(locale: string, timeZone?: string) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZoneName: "longGeneric",
    timeZone,
  }).formatToParts();
  return parts.find(({ type }) => type === "timeZoneName")?.value ?? "UTC";
}

/** Rounds up, so a file just over a limit never seems to fit. */
export function formatBytes(bytes: number, locale: string) {
  const megabyte = 1024 * 1024;
  const large = bytes >= megabyte;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: large ? "megabyte" : "kilobyte",
    maximumFractionDigits: large ? 1 : 0,
    roundingMode: "ceil",
  }).format(bytes / (large ? megabyte : 1024));
}
