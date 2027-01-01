const moment = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/** A time in an email or in what the command prints. A page has the clock of whoever reads it. */
export const say = (date: Date) => `${moment.format(date)} UTC`;
