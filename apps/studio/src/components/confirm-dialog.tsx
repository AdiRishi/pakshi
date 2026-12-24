import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";
import { Alert } from "./states.tsx";

interface ConfirmDialogProps {
  title: string;
  description: ReactNode;
  action: string;
  danger?: boolean;
  pending: boolean;
  /** Why the last attempt changed nothing. */
  problem: string | undefined;
  onCancel: () => void;
  /** What the button that changes nothing says. "Cancel" unless given. */
  dismiss?: string;
  onConfirm: () => void;
  /** Where the focus goes on closing. `true` is what opened the dialog, `false` leaves it to the caller. */
  finalFocus?: () => HTMLElement | null | boolean;
}

/** Asks before something that can't be undone. */
export function ConfirmDialog({
  title,
  description,
  action,
  danger = false,
  pending,
  problem,
  onCancel,
  dismiss,
  onConfirm,
  finalFocus,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      modal="alert"
      onClose={onCancel}
      title={title}
      description={description}
      {...(finalFocus && { finalFocus })}
    >
      {problem && (
        <div className="mt-5">
          <Alert>{problem}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onCancel}>{dismiss ?? t("common.cancel")}</Button>
        <Button variant={danger ? "danger" : "primary"} pending={pending} onClick={onConfirm}>
          {action}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
