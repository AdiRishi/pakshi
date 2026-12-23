import type { ContentDraft } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { entryQuery, useConfig } from "./data.ts";
import { titleOf } from "./entries.ts";

/** Falls back to the title in the default language, so an untranslated entry stays recognisable. */
export function EntryTitle({ draft }: { draft: ContentDraft }) {
  const { t } = useTranslation();
  const config = useConfig();
  const { collection, id, locale, data } = draft;
  const fields = config.collections[collection]?.fields ?? {};
  const own = titleOf(fields, data);
  const { data: original } = useQuery({
    ...entryQuery(collection, id, config.defaultLocale),
    enabled: !own && locale !== config.defaultLocale,
  });
  if (own) return <span lang={locale}>{own}</span>;
  const borrowed = original && titleOf(fields, original.data);
  if (borrowed) {
    return (
      <span lang={config.defaultLocale} className="text-muted">
        {borrowed}
      </span>
    );
  }
  return <span className="text-muted">{t("content.untitled")}</span>;
}
