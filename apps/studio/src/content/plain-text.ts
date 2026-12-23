import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { richTextToPlain } from "./document.ts";
import { fieldLabel } from "./entries.ts";
import type { Input, Inputs } from "./inputs.ts";

interface Reading {
  t: TFunction;
  locale: string;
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
  const { t, locale, imageName } = reading;
  switch (input.type) {
    case "text":
      return input.value.trim();
    case "media":
      return input.value && imageName(input.value);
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
  const locale = useLocale();
  return (input: Input) => toPlainText(input, { t, locale, imageName });
}
