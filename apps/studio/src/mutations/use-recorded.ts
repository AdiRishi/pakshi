import { decide, type Outcome } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { refreshShopAndMoney } from "../money/data.ts";
import { words } from "./words.ts";

/** Says why something wasn't saved, and that an earlier try may have been. */
export function useRefusalWords() {
  const text = useWords(words);
  return ({ message, isUnsure }: { readonly message: string; readonly isUnsure: boolean }) =>
    isUnsure ? `${message} ${text.unsure}` : message;
}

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

/**
 * One decision of this page, such as a delivery that somebody counts in. Keep it above whatever draws
 * itself again, so that a retry has the same key. `first` is that key if something else names it too.
 */
export function useRecorded<Typed = void>(first?: string) {
  const client = useQueryClient();
  const [decision] = useState(() => decide<Typed>(api, first));
  // Whoever leaves without an answer has to see what is there now before they decide the same again.
  useEffect(
    () => () => {
      if (decision.unanswered.length) refreshShopAndMoney(client).catch(reportError);
    },
    [client, decision],
  );
  return { decision, settled: useSettled() };
}
