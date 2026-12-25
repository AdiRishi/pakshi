import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";

interface LeaveGuardProps {
  /** Says whether something would be lost. It can save first. */
  isUnsaved: () => boolean | Promise<boolean>;
  /** For closing the window, where nothing can be saved first. */
  warns: boolean;
}

export function LeaveGuard({ isUnsaved, warns }: LeaveGuardProps) {
  const { t } = useTranslation();
  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: isUnsaved,
    enableBeforeUnload: () => warns,
    withResolver: true,
  });
  return (
    <Dialog
      open={status === "blocked"}
      modal="alert"
      onClose={() => reset?.()}
      title={t("saving.leaveTitle")}
      description={t("saving.leaveHelp")}
    >
      <DialogActions>
        <Button onClick={() => proceed?.()}>{t("saving.leave")}</Button>
        <Button variant="primary" onClick={() => reset?.()}>
          {t("saving.stay")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
