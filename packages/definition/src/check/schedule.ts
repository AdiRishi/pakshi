const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const weekdays = "sun mon tue wed thu fri sat".split(" ");
const parts = [
  { least: 0, most: 59 },
  { least: 0, most: 23 },
  { least: 1, most: 31 },
  { least: 1, most: 12, names: months, first: 1 },
  { least: 0, most: 7, names: weekdays, first: 0 },
];
const daysIn = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

type Part = (typeof parts)[number];

/** The numbers that one part of a schedule stands for, or `undefined` if nobody can read it. */
function numbersIn(written: string, { least, most, names = [], first = 0 }: Part) {
  const read = (text: string) => {
    const name = names.indexOf(text.toLowerCase());
    if (name >= 0) return name + first;
    const number = /^\d+$/u.test(text) ? Number(text) : Number.NaN;
    return number >= least && number <= most ? number : undefined;
  };
  const numbers: number[] = [];
  for (const piece of written.split(",")) {
    const [, range = "", step] = /^([^/]+)(?:\/([1-9]\d*))?$/u.exec(piece) ?? [];
    const [from = "", until, ...more] =
      range === "*" ? [String(least), String(most)] : range.split("-");
    const start = read(from);
    const end = until === undefined ? (step === undefined ? start : most) : read(until);
    if (start === undefined || end === undefined || start > end || more.length) return undefined;
    if (step !== undefined && Number(step) > most) return undefined;
    for (let number = start; number <= end; number += Number(step ?? 1)) numbers.push(number);
  }
  return numbers;
}

/** Whether a schedule such as "0 9 * * mon" can be read, and ever comes. */
function isSchedule(cron: string) {
  const written = cron.trim().split(/\s+/u);
  if (written.length !== parts.length) return false;
  const read = parts.map((part, index) => numbersIn(written[index] ?? "", part));
  if (read.includes(undefined)) return false;
  // The 30th of February never comes, unless a weekday is enough.
  const [, , days = [], inMonths = []] = read;
  const isAnyWeekday = written[4]?.startsWith("*");
  return (
    !isAnyWeekday || inMonths.some((month) => days.some((day) => day <= (daysIn[month - 1] ?? 0)))
  );
}

/** `name` is that of the job, as in `site.job(name, { cron })`. */
export const checkSchedule = (name: string, cron: string) =>
  isSchedule(cron)
    ? []
    : [
        `The job "${name}" has the schedule "${cron}", which nobody can read or which never comes. Write minute, hour, day, month and weekday, as in "0 9 * * *" for nine each morning.`,
      ];
