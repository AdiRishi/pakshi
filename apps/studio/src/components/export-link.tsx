import type { Json } from "@pakshi/staff";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { useClock } from "../clock.ts";
import { buttonClass } from "./button.tsx";

/** Downloads what a list shows, with its filters. */
export function ExportLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      download
      aria-label={label}
      title={label}
      className={buttonClass({ variant: "quiet", iconOnly: true })}
    >
      <Download aria-hidden />
    </a>
  );
}

interface ExportListProps {
  module: string;
  /** The download that the module offers for this list. */
  name: string;
  /** What the list shows now. */
  query: Readonly<Record<string, Json | undefined>>;
}

/** The whole list as a file, with the headings and the clock that this reader sees. */
export function ExportList({ module, name, query }: ExportListProps) {
  const { t, i18n } = useTranslation();
  const { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = useClock();
  const view = { ...query, language: i18n.language, timeZone };
  return (
    <ExportLink
      href={api.moduleUrl(module, name, { query: JSON.stringify(view) })}
      label={t("common.export")}
    />
  );
}
