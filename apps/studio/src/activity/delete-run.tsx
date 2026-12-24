import { StaffError, type WorkflowDetail } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { runQuery, workflowsKey } from "./data.ts";

/** Deletes an ended run, whose input and decisions can name a person. */
export function DeleteRun({ run: { id, key } }: { run: Pick<WorkflowDetail, "id" | "key"> }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const deleted = useRef(false);
  const remove = useMutation({
    mutationFn: async () => {
      try {
        await api.workflows.delete(id);
      } catch (error) {
        // After a lost reply, the run is already gone.
        if (!(error instanceof StaffError && error.status === 404)) throw error;
      }
    },
    onSuccess: async () => {
      deleted.current = true;
      toasts.add({ title: t("activity.workflows.deleted") });
      await navigate({ to: "/activity/workflows", search: (previous) => previous, replace: true });
      client.removeQueries({ queryKey: runQuery(id).queryKey });
      await client.invalidateQueries({ queryKey: workflowsKey });
    },
  });
  return (
    <div className="border-line mt-10 border-t pt-5">
      <Button icon={<Trash2 aria-hidden />} onClick={() => setConfirming(true)}>
        {t("activity.workflows.delete")}
      </Button>
      {confirming && (
        <ConfirmDialog
          danger
          title={t("activity.workflows.deleteTitle", { run: key })}
          description={t("activity.workflows.deleteHelp")}
          action={t("activity.workflows.deleteAction")}
          pending={remove.isPending}
          problem={remove.error ? describeError(t, remove.error) : undefined}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate()}
          // The page that opened this goes with the run.
          finalFocus={() => !deleted.current || document.getElementById("content")}
        />
      )}
    </div>
  );
}
