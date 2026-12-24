import type { StaffCollection, StoredRecord } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import type { Input } from "../content/inputs.ts";
import { usePlainText } from "../content/plain-text.ts";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import {
  findCollection,
  recordInputs,
  recordTitle,
  referenceIds,
  type Collections,
} from "./data.ts";
import { useTitles } from "./titles.ts";

export interface ListedRecord {
  record: StoredRecord;
  title: string;
  /** When the record was added. */
  created: string;
  /** Each field that has a value, as text, except the one that names the record. */
  texts: ReadonlyMap<string, string>;
}

/** Reads the records for the list, naming whatever their references point at. */
export function useListed(
  collection: StaffCollection,
  collections: Collections,
  records: readonly StoredRecord[],
): readonly ListedRecord[] {
  const { t } = useTranslation();
  const plainText = usePlainText();
  const locale = useLocale();
  const { titles, pending } = useTitles(
    Object.entries(collection.fields).flatMap(([name, field]) =>
      field.type === "reference"
        ? [
            {
              name: field.collection,
              records: findCollection(collections, field.collection),
              ids: records.flatMap((record) => referenceIds(record, name)),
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

  return records.map((record) => {
    const created = formatMoment(Date.parse(record.createdAt), locale, "medium");
    const title = recordTitle(collection, record) || created;
    const texts = Object.entries(recordInputs(collection, record)).flatMap(([name, input]) => {
      const text = read(input);
      return text && text !== title ? [[name, text] as const] : [];
    });
    return { record, title, created, texts: new Map(texts) };
  });
}
