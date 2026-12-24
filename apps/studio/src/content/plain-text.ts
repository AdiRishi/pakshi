import { richTextToPlain } from "@repo/fields/site";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { useClock, type Clock } from "../clock.ts";
import { formatDate, formatMoment } from "../format.ts";
import { readLabel } from "../i18n/index.ts";
import { formatMoney, parseMoney } from "../money.ts";
import { fieldLabel, optionName } from "./entries.ts";
import type { Input, Inputs } from "./inputs.ts";

interface Reading {
  t: TFunction;
  clock: Clock;
  /** An image's ID means nothing to a reader, so it needs a name to be worth showing. */
  imageName: (id: string) => string;
}

function joined(inputs: Inputs, reading: Reading) {
  return Object.entries(inputs)
    .filter(([, input]) => input.type !== "boolean" || input.value)
    .map(([name, input]) =>
      input.type === "boolean" ? fieldLabel(name, input.field) : toPlainText(input, reading),
    )
    .filter(Boolean)
    .join("\n");
}

function toPlainText(input: Input, reading: Reading): string {
  const { t, clock, imageName } = reading;
  const { locale } = clock;
  switch (input.type) {
    case "text":
    case "list":
      return input.value.trim();
    case "select":
      if (input.value) return optionName(input.field, input.value);
      return input.field.emptyLabel ? readLabel(input.field.emptyLabel) : "";
    case "media":
      return input.value && imageName(input.value);
    case "number":
    case "integer":
      return input.value && Number(input.value).toLocaleString(locale);
    case "money": {
      const { currency } = input.field;
      const amount = parseMoney(input.value, currency);
      return amount === undefined ? input.value : formatMoney(amount, currency, locale);
    }
    case "date":
      return input.value && formatDate(input.value, locale);
    case "datetime":
      return input.value && formatMoment(Date.parse(input.value), clock);
    case "boolean":
      return t(input.value ? "common.yes" : "common.no");
    case "richText":
      return input.value.document ? richTextToPlain(input.value.document) : "";
    case "reference":
      return "";
    case "group":
      return joined(input.value, reading);
    case "blocks":
      return input.value
        .map((block) => (block.known ? joined(block.data, reading) : fieldLabel(block.type)))
        .filter(Boolean)
        .join("\n");
  }
}

/** Reads any value as text, for previews, translation help and comparisons. */
export function usePlainText(imageName: Reading["imageName"] = () => "") {
  const { t } = useTranslation();
  const clock = useClock();
  return (input: Input) => toPlainText(input, { t, clock, imageName });
}
