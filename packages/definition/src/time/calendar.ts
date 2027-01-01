/** A day on the ISO calendar, without a time or place. */
export const isDay = (text: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false;
  try {
    Temporal.PlainDate.from(text);
    return true;
  } catch {
    return false;
  }
};

export const isTimeOfDay = (text: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(text);

export const addDays = (day: string, days: number) =>
  Temporal.PlainDate.from(day).add({ days }).toString();

export const daysBetween = (from: string, until: string) =>
  Temporal.PlainDate.from(from).until(until).days;

export const firstOfMonth = (day: string, months = 0) =>
  Temporal.PlainDate.from(day).with({ day: 1 }).add({ months }).toString();
