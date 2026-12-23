import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";

/** A site with one collection sees its name in place of the area's. */
export function RecordsLabel() {
  const { t } = useTranslation();
  const { data: collections, isPending } = useQuery(recordCollectionsQuery);
  if (isPending) return <span className="opacity-0">{t("shell.records")}</span>;
  const [only, another] = collections ?? [];
  return only && !another ? only.label : t("shell.records");
}
