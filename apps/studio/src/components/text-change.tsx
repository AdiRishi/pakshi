import { useTranslation } from "react-i18next";

import { describeTextChange } from "../content/entries.ts";

/** Shows what one text gained and lost, with only a few words around it. */
export function TextChange({ from, to }: { from: string; to: string }) {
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
