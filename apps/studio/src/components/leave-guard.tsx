import { useBlocker } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { isUploading, useIsUploading } from "../uploads.ts";
import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";
import { words } from "./words.ts";

interface LeaveGuardProps {
  /** Says whether something would be lost. It can save first. */
  isUnsaved: () => boolean | Promise<boolean>;
  /** For closing the window, where nothing can be saved first. */
  warns: boolean;
  warning?: { title: string; description: string } | undefined;
}

/** Asks before somebody leaves something behind: what isn't saved, or a file on its way. */
export function LeaveGuard({ isUnsaved, warns, warning }: LeaveGuardProps) {
  const text = useWords(words);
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
      title={isSending ? text.fileLeaveTitle : (warning?.title ?? text.leaveTitle)}
      description={isSending ? text.fileLeaveHelp : (warning?.description ?? text.leaveHelp)}
    >
      <DialogActions>
        <Button onClick={() => proceed?.()}>{text.leave}</Button>
        <Button variant="primary" onClick={() => reset?.()}>
          {text.stay}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
