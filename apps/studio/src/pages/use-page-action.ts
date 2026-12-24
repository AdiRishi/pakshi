import type { StaffAction, StaffCollection, StoredRecord } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { toasts } from "../components/toasts.tsx";
import { recordsKey } from "./queries.ts";

interface RecordAction extends Pick<StaffAction, "action" | "input"> {
  /** The record as staff saw it when they chose the action, unless it starts from none. */
  record?: StoredRecord | undefined;
}

/** Runs the site's own code for a record and explains its answer. */
export function useRecordAction({ name }: StaffCollection, inDialog: boolean) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const run = useMutation({
    // Pressing the button again after a lost reply repeats the same run.
    mutationFn: ({ record, action, input }: RecordAction) =>
      once(
        "record-action",
        {
          collection: name,
          ...(record && { id: record.id, version: record.version }),
          action,
          input,
        },
        (run, key) => api.data("action", { ...run, key }),
      ),
    onSuccess: (result) => {
      if (result.status === "done") toasts.add({ title: result.message ?? t("records.saved") });
    },
    onSettled: () => client.invalidateQueries({ queryKey: recordsKey(name) }),
  });

  function problem() {
    if (run.error) return describeError(t, run.error);
    switch (run.data?.status) {
      case "refused":
        return run.data.message;
      case "conflict":
        return t(inDialog ? "records.conflictEdit" : "records.conflict");
      case "missing":
        return t("records.missing");
      default:
        return undefined;
    }
  }
  return { ...run, problem: problem() };
}
