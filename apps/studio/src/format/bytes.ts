const megabyte = 1024 * 1024;

/** Rounds up, so that a file just over a limit never seems to fit. */
export function formatBytes(bytes: number, locale: string) {
  const [amount, unit] =
    bytes >= 1024 * megabyte
      ? [bytes / (1024 * megabyte), "gigabyte"]
      : bytes >= megabyte
        ? [bytes / megabyte, "megabyte"]
        : [bytes / 1024, "kilobyte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    maximumFractionDigits: unit === "kilobyte" ? 0 : 1,
    roundingMode: "ceil",
  }).format(amount);
}
