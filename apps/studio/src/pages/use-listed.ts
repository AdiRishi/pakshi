import type { PageEntry, Row } from "@pakshi/staff";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import type { Input } from "../content/inputs.ts";
import { usePlainText } from "../content/plain-text.ts";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { referenceIds, rowInputs, rowTitle } from "./data.ts";
import { useTitles } from "./titles.ts";

const Moment = z.catch(z.optional(z.string()), undefined);

export interface ListedRow {
  row: Row;
  title: string;
  /** When the row was added, if the module says so. */
  created: string | undefined;
  /** Each field that has a value, as text, except the one that names the record. */
  texts: ReadonlyMap<string, string>;
}

/** Reads the rows for the list, naming whatever their references point at. */
export function useListed(page: PageEntry, rows: readonly Row[]): readonly ListedRow[] {
  const { t } = useTranslation();
  const plainText = usePlainText();
  const locale = useLocale();
  const { titles, pending } = useTitles(
    page,
    Object.entries(page.fields).flatMap(([name, field]) =>
      field.type === "reference"
        ? [
            {
              collection: field.collection,
              ids: rows.flatMap((row) => referenceIds(row, name)),
            },
          ]
        : [],
    ),
  );

  function read(input: Input) {
    if (input.type === "reference")
      return input.value
        .map((id) => titles.get(id) ?? (pending ? "" : t("records.unavailable")))
        .join(", ");
    if (input.type === "datetime" && input.value)
      return formatMoment(Date.parse(input.value), locale, "medium");
    return plainText(input);
  }

  return rows.map((row) => {
    const added = Moment.parse(row["createdAt"]);
    const created =
      added === undefined ? undefined : formatMoment(Date.parse(added), locale, "medium");
    const title = rowTitle(page, row) || created || row.id;
    const texts = Object.entries(rowInputs(page, row)).flatMap(([name, input]) => {
      const text = read(input);
      return text && text !== title ? [[name, text] as const] : [];
    });
    return { row, title, created, texts: new Map(texts) };
  });
}
