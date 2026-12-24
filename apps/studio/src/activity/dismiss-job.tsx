import type { JobFailure } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { jobsKey } from "./data.ts";

/** Deletes a failed job, whose data can include someone's address and message. */
export function DismissJob({ failure: { id }, job }: { failure: JobFailure; job: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const answered = useRef(false);
  const dismiss = useMutation({
    mutationFn: () => api.jobs("dismiss", { id }),
    onSuccess: ({ dismissed }) => {
      answered.current = true;
      toasts.add({
        title: t(dismissed ? "activity.jobs.dismissed" : "activity.jobs.alreadyDismissed"),
      });
      setConfirming(false);
    },
    onSettled: () => client.invalidateQueries({ queryKey: jobsKey }),
  });
  return (
    <>
      <Button
        aria-label={t("activity.jobs.dismissName", { job })}
        onClick={() => setConfirming(true)}
      >
        {t("activity.jobs.dismiss")}
      </Button>
      {confirming && (
        <ConfirmDialog
          danger
          title={t("activity.jobs.dismissTitle", { job })}
          description={t("activity.jobs.dismissHelp")}
          action={t("activity.jobs.dismiss")}
          pending={dismiss.isPending}
          problem={dismiss.error ? describeError(t, dismiss.error) : undefined}
          onCancel={() => setConfirming(false)}
          onConfirm={() => dismiss.mutate()}
          // The button that opened this goes with the job.
          finalFocus={() => !answered.current || document.getElementById("content")}
        />
      )}
    </>
  );
}
