import { decide, type Decision, type Outcome } from "@repo/staff-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

/** Says why something wasn't saved, and that an earlier try may have been. */
export function useRefusalWords() {
  const text = useWords(words);
  return ({ message, isUnsure }: { readonly message: string; readonly isUnsure: boolean }) =>
    isUnsure ? `${message} ${text.unsure}` : message;
}

/**
 * Whether an earlier try is as open as before, because this one brought no answer about it. The Runtime
 * checks who asks before it looks at what was saved, so a missing right, a missing code or too many wrong
 * ones say nothing either.
 */
export const isStillOpen = (outcome: Outcome<unknown, unknown>) =>
  outcome.status === "unanswered" ||
  (outcome.status === "refused" &&
    outcome.isUnsure &&
    ["second_step", "too_many", "not_allowed", "signed_out"].includes(outcome.refusal.code));

/** What a form shows for an answer that has nothing more to say than why it stays open. */
export function useSettled() {
  const text = useWords(words);
  const explain = useRefusalWords();
  return <Value, Typed>(outcome: Outcome<Value, Typed>) => {
    switch (outcome.status) {
      case "saved":
        return undefined;
      case "saved_earlier":
        return { problem: text.savedEarlier };
      case "busy":
        return { problem: text.busy };
      case "unanswered":
        throw outcome.error;
      case "refused":
        if (!outcome.isUnsure) throw outcome.refusal;
        return { problem: explain({ ...outcome, message: outcome.refusal.message }) };
    }
  };
}

/** Reads again what somebody may have changed. */
export type Refresh = (client: QueryClient) => Promise<void>;

/**
 * Whoever leaves decisions without an answer has to see what is there now before they decide the same
 * again. One that is still on its way may lose its answer only then.
 */
export function useRefreshOnLeaving(
  refresh: Refresh,
  decisionsNow: () => Iterable<Pick<Decision<unknown>, "unanswered" | "whenIdle">>,
) {
  const client = useQueryClient();
  const leave = useEffectEvent(async () => {
    const left = [...decisionsNow()];
    await Promise.all(left.map(({ whenIdle }) => whenIdle()));
    if (left.some(({ unanswered }) => unanswered.length)) await refresh(client);
  });
  useEffect(
    () => () => {
      leave().catch(reportError);
    },
    [],
  );
}

/**
 * One decision of this page, such as a delivery that somebody counts in. Keep it above whatever draws
 * itself again, so that a retry has the same key. `first` is that key if something else names it too.
 */
export function useRecorded<Typed = void>(refresh: Refresh, first?: string) {
  const [decision] = useState(() => decide<Typed>(api, first));
  useRefreshOnLeaving(refresh, () => [decision]);
  return { decision, settled: useSettled() };
}
