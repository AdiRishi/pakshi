/** A time that a clock shows on any day, such as "09:05" or "18:30". */
export const isTimeOfDay = (text: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(text);

/** A day that the calendar has, such as "2027-02-28". */
export const isDay = (text: string) => {
  const midnight = /^\d{4}-\d{2}-\d{2}$/u.test(text) ? Date.parse(text) : Number.NaN;
  return !Number.isNaN(midnight) && new Date(midnight).toISOString().startsWith(text);
};
