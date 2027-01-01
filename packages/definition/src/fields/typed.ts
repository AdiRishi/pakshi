import { numberIn, readAmount, readDecimal, type Source } from "../numbers.ts";
import { wireMoney, type WireMoney } from "../wire/wire.ts";
import type { FieldDefinition } from "./fields-schema.ts";
import { wrongInNumber } from "./plain-rules.ts";

type Typed = Extract<FieldDefinition, { readonly kind: "number" | "money" }>;

/**
 * Turns what somebody wrote for a field into its value, and nothing into `null`. What can't be read goes
 * on as it is, so that the check of the field says what is wrong with it.
 */
export function readTyped(
  field: Typed,
  written: string,
  source: Source,
): number | string | WireMoney | null {
  const text = written.trim();
  if (field.kind === "money") {
    const { currency } = field;
    const read = readAmount(text, {
      ...(source.source === "control" ? { source: "localized", locale: source.locale } : source),
      currency,
    });
    if (read.state === "empty") return null;
    return read.state === "valid" ? wireMoney(read.units, currency) : text;
  }
  const read = readDecimal(text, { ...source, decimals: field.decimals ?? 0 });
  if (read.state === "empty") return null;
  if (read.state === "valid") return read.value;
  if (read.state !== "invalid" || read.why !== "precision") return text;
  // It stays a number, so that the visitor hears how many decimals there can be.
  const value = numberIn(read.digits ?? "");
  const isTooPrecise =
    value !== undefined && wrongInNumber(field, value).some(({ is }) => is === "too precise");
  return isTooPrecise ? value : text;
}
