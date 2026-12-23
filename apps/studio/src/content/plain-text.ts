import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { richTextToPlain } from "./document.ts";
import { fieldLabel } from "./entries.ts";
import type { Input, Inputs } from "./inputs.ts";

function joined(inputs: Inputs, t: TFunction, locale: string) {
  return Object.entries(inputs)
    .filter(([, input]) => input.type !== "boolean" || input.value)
    .map(([name, input]) =>
      input.type === "boolean" ? fieldLabel(name, input.field) : toPlainText(input, t, locale),
    )
    .filter(Boolean)
    .join("\n");
}

function toPlainText(input: Input, t: TFunction, locale: string): string {
  switch (input.type) {
    case "text":
    case "media":
      return input.value.trim();
    case "number":
      return input.value && Number(input.value).toLocaleString(locale);
    case "datetime":
      return input.value && formatMoment(Date.parse(input.value), locale);
    case "boolean":
      return t(input.value ? "content.yes" : "content.no");
    case "richText":
      return input.value.document ? richTextToPlain(input.value.document) : "";
    case "reference":
      return "";
    case "group":
      return joined(input.value, t, locale);
    case "blocks":
      return input.value
        .map((block) => (block.known ? joined(block.data, t, locale) : fieldLabel(block.type)))
        .filter(Boolean)
        .join("\n");
  }
}

/** Reads any value as text, for previews, translation help and comparisons. */
export function usePlainText() {
  const { t } = useTranslation();
  const locale = useLocale();
  return (input: Input) => toPlainText(input, t, locale);
}
