import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";

export function LeaveGuard({ dirty, help }: { dirty: boolean; help: string }) {
  const { t } = useTranslation();
  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  return (
    <Dialog
      open={status === "blocked"}
      modal="alert"
      onClose={() => reset?.()}
      title={t("leave.title")}
      description={help}
    >
      <DialogActions>
        <Button onClick={() => proceed?.()}>{t("leave.leave")}</Button>
        <Button variant="primary" onClick={() => reset?.()}>
          {t("leave.stay")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
