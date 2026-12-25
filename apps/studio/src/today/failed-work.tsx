import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

type FailedJobs = NonNullable<Answer<"attention.list">[number]["failedJobs"]>;

/** For work that Pakshi has given up, such as emails that nobody took. */
export function FailedWork({ ids, canRunAgain, title }: FailedJobs & { title: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const [isDismissing, setIsDismissing] = useState(false);
  const showAgain = () =>
    client.invalidateQueries({ queryKey: ask("attention.list", {}).queryKey });
  const run = useMutation({
    mutationFn: () => api.call("jobs.run_again", { ids }),
    onSuccess: () => toasts.add({ title: t("today.runs") }),
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
    onSettled: showAgain,
  });
  const dismiss = useMutation({
    mutationFn: () => api.call("jobs.dismiss", { ids }),
    onSuccess: async () => {
      toasts.add({ title: t("today.dismissed") });
      await showAgain();
    },
  });
  return (
    <div className="flex flex-wrap gap-2 pb-4 pl-17">
      {canRunAgain && (
        <Button
          aria-label={`${t("common.retry")}: ${title}`}
          pending={run.isPending}
          onClick={() => run.mutate()}
        >
          {t("common.retry")}
        </Button>
      )}
      <Button
        variant="quiet"
        aria-label={`${t("today.dismiss")}: ${title}`}
        onClick={() => setIsDismissing(true)}
      >
        {t("today.dismiss")}
      </Button>
      {isDismissing && (
        <FormDialog
          title={t("today.dismissTitle")}
          description={t("today.dismissHelp")}
          action={t("today.dismiss")}
          pending={dismiss.isPending}
          problem={dismiss.error ? explain(dismiss.error) : undefined}
          onClose={() => setIsDismissing(false)}
          onSubmit={() => dismiss.mutate()}
        />
      )}
    </div>
  );
}
