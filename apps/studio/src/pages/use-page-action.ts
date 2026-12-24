import type { Row, Values } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { toasts } from "../components/toasts.tsx";
import { usePage } from "./data.ts";
import { pagesKey } from "./queries.ts";

interface PageRun {
  action: string;
  input: Values;
  /** The row as staff saw it when they chose the action, unless it starts from none. */
  row?: Row | undefined;
}

/** Runs a module's action, or the site's own code, and explains its answer. */
export function usePageAction(inDialog: boolean) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const page = usePage();
  const { module, name } = page;
  const run = useMutation({
    // Pressing the button again after a lost reply repeats the same run.
    mutationFn: ({ action, input, row }: PageRun) =>
      once(
        `${module}/${name}.run.${action}`,
        {
          ...(row && { id: row.id, ...(row.version !== undefined && { version: row.version }) }),
          input,
        },
        (run, key) => api.page(module, name)(`run.${action}`, { ...run, key }),
      ),
    onSuccess: (result) => {
      if (result.status === "done") toasts.add({ title: result.message ?? t("records.saved") });
    },
    onSettled: () => client.invalidateQueries({ queryKey: pagesKey(page) }),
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
