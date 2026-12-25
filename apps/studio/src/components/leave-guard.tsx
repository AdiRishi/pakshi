import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { isUploading, useIsUploading } from "../uploads.ts";
import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";

interface LeaveGuardProps {
  /** Says whether something would be lost. It can save first. */
  isUnsaved: () => boolean | Promise<boolean>;
  /** For closing the window, where nothing can be saved first. */
  warns: boolean;
}

/** Asks before somebody leaves something behind: what isn't saved, or a file on its way. */
export function LeaveGuard({ isUnsaved, warns }: LeaveGuardProps) {
  const { t } = useTranslation();
  const isSending = useIsUploading();
  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: async () => isUploading() || isUnsaved(),
    enableBeforeUnload: () => warns || isUploading(),
    withResolver: true,
  });
  return (
    <Dialog
      open={status === "blocked"}
      modal="alert"
      onClose={() => reset?.()}
      title={t(isSending ? "files.leaveTitle" : "saving.leaveTitle")}
      description={t(isSending ? "files.leaveHelp" : "saving.leaveHelp")}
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
