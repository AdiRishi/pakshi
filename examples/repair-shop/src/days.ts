import { shop } from "./shop.ts";

const shopDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: shop.timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The date at the shop, as YYYY-MM-DD. */
export function dayKey(date: Date) {
  return shopDay.format(date);
}

export function formatDay(day: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(day));
}

/** The next ten days the shop is open, starting tomorrow. */
export function dropOffDays(today: string) {
  const days: string[] = [];
  const day = new Date(today);
  while (days.length < 10) {
    day.setUTCDate(day.getUTCDate() + 1);
    const key = day.toISOString().slice(0, 10);
    if (shop.openDays.includes(day.getUTCDay()) && !shop.holidays.includes(key.slice(5))) {
      days.push(key);
    }
  }
  return days;
}
