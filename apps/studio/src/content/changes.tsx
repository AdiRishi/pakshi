import { useQueries } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useTranslation } from "react-i18next";

import { entryQuery, useConfig } from "./data.ts";
import { changedFields, describeTextChange, fieldLabel, titleOf } from "./entries.ts";
import type { Input, InputOf, Inputs } from "./inputs.ts";
import { usePlainText } from "./plain-text.ts";

interface FieldChangesProps {
  from: Inputs;
  to: Inputs;
  locale: string;
}

/** Lists what differs between two versions, showing only the words that moved. */
export function FieldChanges({ from, to, locale }: FieldChangesProps) {
  const { t } = useTranslation();
  const multilingual = useConfig().locales.length > 1;
  return (
    <ul className="divide-line bg-mist divide-y rounded-xl px-4">
      {changedFields(from, to).map((name) => {
        const before = from[name];
        const after = to[name];
        if (!before || !after) return null;
        return (
          <li key={name} className="grid gap-x-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <div>
              <p className="font-medium">{fieldLabel(name, after.field)}</p>
              {multilingual && !after.field.localized && (
                <p className="text-muted flex items-center gap-1.5">
                  <Globe aria-hidden className="size-3.5" />
                  {t("content.shared")}
                </p>
              )}
            </div>
            <ValueChange from={before} to={after} locale={locale} />
          </li>
        );
      })}
    </ul>
  );
}

export function ValueChange({ from, to, locale }: { from: Input; to: Input; locale: string }) {
  const plainText = usePlainText();
  if (from.type === "reference" && to.type === "reference") {
    return <ReferenceChange from={from} to={to} locale={locale} />;
  }
  return <TextChange from={plainText(from)} to={plainText(to)} />;
}

function ReferenceChange({
  from,
  to,
  locale,
}: {
  from: InputOf<"reference">;
  to: InputOf<"reference">;
  locale: string;
}) {
  const { t } = useTranslation();
  const { collection } = to.field;
  const fields = useConfig().collections[collection]?.fields ?? {};
  const ids = [...new Set([...from.value, ...to.value])];
  const titles = useQueries({
    queries: ids.map((id) => entryQuery(collection, id, locale)),
    combine: (results) =>
      new Map(
        results.map(({ data }, index) => [
          ids[index],
          (data && titleOf(fields, data.data)) || t("content.untitled"),
        ]),
      ),
  });
  const names = (input: InputOf<"reference">) => input.value.map((id) => titles.get(id)).join(", ");
  return <TextChange from={names(from)} to={names(to)} />;
}

function TextChange({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  // Moving a block or changing bold text leaves the words as they were.
  if (from === to) return <p className="text-muted">{t("content.layoutChanged")}</p>;
  const { before, removed, added, after } = describeTextChange(from, to);
  return (
    <p className="max-h-40 min-w-0 overflow-y-auto wrap-anywhere whitespace-pre-line">
      {before}
      {removed && (
        <del className="text-danger decoration-danger/50">
          <span className="sr-only">{t("content.removedText")} </span>
          {removed}
        </del>
      )}
      {removed && added && " "}
      {added && (
        <ins className="text-mint-ink bg-mint-wash no-underline">
          <span className="sr-only">{t("content.addedText")} </span>
          {added}
        </ins>
      )}
      {after}
    </p>
  );
}
