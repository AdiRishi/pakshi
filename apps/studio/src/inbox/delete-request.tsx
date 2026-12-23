import type { SubmissionDetail } from "@pakshi/staff";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Consequences } from "./consequences.tsx";
import { useDelete } from "./inbox-data.ts";
import { contactOf } from "./summary.ts";

export function DeleteRequest({ submission }: { submission: SubmissionDetail }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const { receipt, answers, attachments } = submission;
  const remove = useDelete(receipt);
  const contact = contactOf(answers);
  return (
    <div className="border-line mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-5">
      <p className="text-muted flex-1 basis-60 text-pretty">{t("inbox.delete.help")}</p>
      <Button icon={<Trash2 aria-hidden />} onClick={() => setConfirming(true)}>
        {t("inbox.delete.action")}
      </Button>
      <Dialog
        open={confirming}
        modal="alert"
        onClose={() => setConfirming(false)}
        title={
          contact ? t("inbox.delete.titleFrom", { contact }) : t("inbox.delete.title", { receipt })
        }
        description={t("inbox.delete.confirmHelp", { count: Object.keys(attachments).length })}
      >
        <Consequences items={[t("inbox.delete.copies"), t("inbox.delete.messages")]} />
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
          <Button variant="danger" pending={remove.isPending} onClick={() => remove.mutate()}>
            {t("inbox.delete.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
