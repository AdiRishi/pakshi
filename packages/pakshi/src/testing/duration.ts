const units = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000 };

/** The milliseconds of a time such as "3 days". Cloudflare Workflows and `advance` read the same ones. */
export function millisecondsOf(duration: string) {
  const [, amount, unit] = /^(\d+(?:\.\d+)?) (minute|hour|day|week)s?$/u.exec(duration) ?? [];
  if (amount === undefined || unit === undefined)
    throw new Error(
      `"${duration}" isn't a length of time. Write a number and minutes, hours, days or weeks, as in "3 days".`,
    );
  // SAFETY: The pattern only lets these units through.
  return Number(amount) * units[unit as keyof typeof units];
}
