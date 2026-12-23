import type { ContentDraft, Fields } from "@pakshi/staff";
import clsx from "clsx";
import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useConfig } from "./data.ts";
import { stateOf, type State } from "./entries.ts";

const dots: Record<State, string> = {
  live: "bg-mint-ink",
  edited: "bg-beak ring-2 ring-beak-wash",
  draft: "ring-[1.5px] ring-control ring-inset",
  untranslated: "border border-dashed border-control",
};

export function StateDot({ state }: { state: State }) {
  return <span aria-hidden className={clsx("size-2 shrink-0 rounded-full", dots[state])} />;
}

export function useEntryState(fields: Fields, draft: ContentDraft) {
  return stateOf(fields, draft, useConfig().locales.length > 1);
}

export function StateMark({ fields, draft }: { fields: Fields; draft: ContentDraft }) {
  const { t } = useTranslation();
  const state = useEntryState(fields, draft);
  return (
    <span className="flex items-center gap-2">
      <StateDot state={state} />
      {t(`content.state.${state}`)}
    </span>
  );
}

export function ScheduleMark({ at }: { at: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  return (
    <span className="mt-0.5 flex items-start gap-1.5">
      <Clock aria-hidden className="mt-0.75 size-3.5 shrink-0" />
      {t("content.scheduledFor", { when: formatMoment(at, locale, "medium") })}
    </span>
  );
}
