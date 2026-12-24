import { useRef, type ReactNode, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";
import { Alert } from "./states.tsx";

interface FormDialogProps {
  title: string;
  description?: ReactNode;
  action: string;
  pending: boolean;
  /** Why the last attempt changed nothing. */
  problem: string | undefined;
  onClose: () => void;
  /** What the button that changes nothing says. "Cancel" unless given. */
  dismiss?: string;
  /** Where the focus goes on closing. `true` is what opened the dialog, `false` leaves it to the caller. */
  finalFocus?: () => HTMLElement | null | boolean;
  /** Sends the form, or marks the fields that need attention. */
  onSubmit: () => void;
  children?: ReactNode;
  /** Shown below the buttons, for a record's history. */
  after?: ReactNode;
}

export function FormDialog({
  title,
  description,
  action,
  pending,
  problem,
  onClose,
  dismiss,
  finalFocus,
  onSubmit,
  children,
  after,
}: FormDialogProps) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending) return;
    flushSync(onSubmit);
    form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }

  return (
    <Dialog
      open
      modal="form"
      onClose={onClose}
      title={title}
      description={description}
      {...(finalFocus && { finalFocus })}
    >
      <form ref={form} noValidate onSubmit={submit} className="mt-5 grid grid-cols-1 gap-5">
        {problem && <Alert>{problem}</Alert>}
        {children}
        <DialogActions>
          <Button onClick={onClose}>{dismiss ?? t("common.cancel")}</Button>
          <Button type="submit" variant="primary" pending={pending}>
            {action}
          </Button>
        </DialogActions>
      </form>
      {after}
    </Dialog>
  );
}
