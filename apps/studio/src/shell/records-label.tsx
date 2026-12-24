import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";
import { fieldLabel } from "../content/entries.ts";

/** A site with one collection sees its name in place of the area's. */
export function RecordsLabel() {
  const { t } = useTranslation();
  const { data: collections, isPending } = useQuery(recordCollectionsQuery);
  if (isPending) return <span className="opacity-0">{t("shell.records")}</span>;
  const [only, another] = collections ?? [];
  return only && !another ? fieldLabel(only.name, only) : t("shell.records");
}
