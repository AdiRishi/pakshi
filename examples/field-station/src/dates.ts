const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });

const weekday = format({ weekday: "short" });
const month = format({ month: "short" });
const day = format({ weekday: "short", day: "numeric", month: "short" });
const night = format({ weekday: "long", day: "numeric", month: "long" });
const span = format({ day: "numeric", month: "long", year: "numeric" });

export const dayOfMonth = (date: string) => new Date(date).getUTCDate();
export const weekdayOf = (date: string) => weekday.format(new Date(date));
export const monthOf = (date: string) => month.format(new Date(date));
export const shortDay = (date: string) => day.format(new Date(date));
export const nightOf = (date: string) => night.format(new Date(date));
export const between = (from: string, to: string) => span.formatRange(new Date(from), new Date(to));

export const nightsBetween = (arrival: string, departure: string) =>
  Math.round((Date.parse(departure) - Date.parse(arrival)) / 86_400_000);

export const count = (number: number, one: string) => `${number} ${number === 1 ? one : `${one}s`}`;
