/** Reads a decimal with a point or a comma as a whole number of its smallest unit. */
export function parseDecimal(text: string, digits: number) {
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(text.replaceAll(/\s/g, ""));
  if (!match) return undefined;
  const [, whole = "", fraction = ""] = match;
  if (fraction.length > digits) return undefined;
  const value = Number(whole + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(value) ? value : undefined;
}

export function decimalInput(value: number, digits: number) {
  const text = String(value).padStart(digits + 1, "0");
  const whole = text.slice(0, text.length - digits);
  const fraction = text.slice(text.length - digits).replace(/0+$/, "");
  return digits && fraction ? `${whole}.${fraction}` : whole;
}

export function currencyDigits(currency: string) {
  const format = new Intl.NumberFormat("en", { style: "currency", currency });
  return format.resolvedOptions().maximumFractionDigits ?? 2;
}

export function parseMoney(text: string, currency: string) {
  return parseDecimal(text, currencyDigits(currency));
}

export function moneyInput(amount: number, currency: string) {
  const digits = currencyDigits(currency);
  const text = decimalInput(amount, digits);
  const [whole, fraction] = text.split(".");
  return fraction ? `${whole}.${fraction.padEnd(digits, "0")}` : text;
}

export function formatMoney(
  amount: number,
  currency: string,
  locale: string,
  signDisplay: "auto" | "exceptZero" = "auto",
) {
  return new Intl.NumberFormat(locale, { style: "currency", currency, signDisplay }).format(
    amount / 10 ** currencyDigits(currency),
  );
}

export function currencyName(currency: string, locale: string) {
  return new Intl.DisplayNames([locale], { type: "currency" }).of(currency) ?? currency;
}
