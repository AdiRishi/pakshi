import type { Question, SubmissionDetail } from "@pakshi/staff";
import type { TFunction } from "i18next";
import { regexes } from "zod/mini";

type Answer = SubmissionDetail["answers"][string];

export function displayName(id: string) {
  const words = id.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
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

export function formatAnswer(
  answer: Answer,
  control: Question["control"] | undefined,
  locale: string,
  dateStyle: "full" | "medium",
) {
  if (control === "integer") return Number(answer).toLocaleString(locale);
  if (control === "date") {
    const date = new Date(`${answer}T00:00:00Z`);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString(locale, { dateStyle, timeZone: "UTC" });
    }
  }
  return String(answer);
}

function startOfDay(time: number) {
  return new Date(time).setHours(0, 0, 0, 0);
}

export function formatDay(time: number, t: TFunction, locale: string) {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(time)) / 86_400_000);
  if (days === 0) return t("inbox.today");
  if (days === 1) return t("inbox.yesterday");
  const sameYear = new Date(time).getFullYear() === new Date().getFullYear();
  return new Date(time).toLocaleDateString(locale, {
    weekday: days < 7 ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: sameYear ? undefined : "numeric",
  });
}

export function formatTime(time: number, locale: string) {
  return new Date(time).toLocaleTimeString(locale, { timeStyle: "short" });
}

export function formatMoment(time: number, locale: string) {
  return new Date(time).toLocaleString(locale, { dateStyle: "long", timeStyle: "short" });
}

export function formatRelative(time: number, locale: string) {
  const hours = Math.max(1, Math.round((time - Date.now()) / 3_600_000));
  return new Intl.RelativeTimeFormat(locale).format(hours, "hour");
}
