import { StaffRefusal } from "@repo/staff-client";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { formatMoment } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";
import type { Draft } from "./draft.ts";

export type Step =
  | { kind: "publish"; languages: readonly string[] }
  | { kind: "schedule"; languages: readonly string[]; at: number }
  | { kind: "unschedule" }
  | { kind: "unpublish"; languages: readonly string[] }
  | { kind: "restore"; number: number };

/** Thrown after the page has shown what is in the way of saving. */
class NotSaved extends Error {}

/** What can happen to an entry as a whole. Everything that is typed is saved first. */
export function useSteps(draft: Draft, entry: { collection: string; id: string }) {
  const { t } = useTranslation();
  const clock = useClock();

  async function run(step: Step) {
    if (!(await draft.save({ isForced: true }))) throw new NotSaved();
    const { state } = draft.read();
    if (!state) throw new NotSaved();
    const { revision } = state;
    switch (step.kind) {
      case "publish":
        return api.call("content.publish", { ...entry, languages: step.languages, revision });
      case "schedule": {
        const { languages, at } = step;
        return api.call("content.schedule", { ...entry, languages, at, revision });
      }
      case "unschedule":
        return api.call("content.unschedule", entry);
      case "unpublish":
        return api.call("content.unpublish", { ...entry, languages: step.languages });
      case "restore":
        return api.call("content.restore_version", { ...entry, number: step.number, revision });
    }
  }

  return useMutation({
    mutationFn: run,
    onSuccess: async (state, step) => {
      if (step.kind === "restore") draft.receive(await api.call("content.open", entry));
      draft.moveOn(state);
      const page = state.published.find(({ language }) =>
        step.kind === "publish" ? step.languages.includes(language) : false,
      )?.page;
      toasts.add({
        title:
          step.kind === "schedule"
            ? t("content.did.schedule", { when: formatMoment(step.at, clock) })
            : t(`content.did.${step.kind}`),
        ...(page && {
          actionProps: {
            children: t("content.seePage"),
            onClick: () => window.open(page, "_blank", "noreferrer"),
          },
        }),
      });
    },
    onError: async (error) => {
      if (error instanceof StaffRefusal && error.code === "condition")
        draft.receive(await api.call("content.open", entry));
    },
  });
}

export type Steps = ReturnType<typeof useSteps>;

/** The error to show. A problem with saving has its own place on the page. */
export const stepError = (error: Error | null) => (error instanceof NotSaved ? null : error);
