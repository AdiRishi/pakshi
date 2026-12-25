/** A time that a clock shows on any day, such as "09:05" or "18:30". */
export const isTimeOfDay = (text: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(text);
