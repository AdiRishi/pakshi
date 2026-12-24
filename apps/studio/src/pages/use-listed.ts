import type { PageEntry, Row } from "@pakshi/staff";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { useClock } from "../clock.ts";
import { titleField } from "../content/entries.ts";
import type { Input } from "../content/inputs.ts";
import { usePlainText } from "../content/plain-text.ts";
import { formatMoment } from "../format.ts";
import { imageQuery } from "../images/data.ts";
import { referenceIds, rowInputs, rowTitle } from "./data.ts";
import { useTitles } from "./titles.ts";

const FileId = z.catch(z.string(), "");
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
  const files = useFileNames(page, rows);
  const plainText = usePlainText((id) => files.get(id) ?? t("content.file"));
  const clock = useClock();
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
      return formatMoment(Date.parse(input.value), clock, "medium");
    return plainText(input);
  }

  const named = titleField(page.fields);
  return rows.map((row) => {
    const added = Moment.parse(row["createdAt"]);
    const created =
      added === undefined ? undefined : formatMoment(Date.parse(added), clock, "medium");
    const title = rowTitle(page, row) || created || row.id;
    const texts = Object.entries(rowInputs(page, row)).flatMap(([name, input]) => {
      const text = read(input);
      return text && name !== named ? [[name, text] as const] : [];
    });
    return { row, title, created, texts: new Map(texts) };
  });
}

/** Someone who may not see private files reads that there is one, and not its name. */
function useFileNames(page: PageEntry, rows: readonly Row[]) {
  const names = Object.entries(page.fields).flatMap(([name, { type }]) =>
    type === "media" ? [name] : [],
  );
  const ids = new Set(rows.flatMap((row) => names.map((name) => FileId.parse(row[name]))));
  ids.delete("");
  return useQueries({
    queries: [...ids].map((id) => imageQuery(id)),
    combine: (results) =>
      new Map(results.flatMap(({ data }) => (data ? [[data.id, data.name] as const] : []))),
  });
}
