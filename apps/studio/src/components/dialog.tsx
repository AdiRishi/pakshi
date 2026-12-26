import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useEnter } from "@repo/ui";
import clsx from "clsx";
import { useCallback, useEffect, useRef, type ReactNode, type SubmitEvent } from "react";
import { flushSync } from "react-dom";

import { useWords } from "../i18n/words.ts";
import { Button } from "./button.tsx";
import { Alert } from "./states.tsx";
import { toasts } from "./toasts.tsx";
import { words } from "./words.ts";

const sizes = { medium: "sm:max-w-lg", large: "sm:max-w-2xl", wide: "sm:max-w-5xl" };

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Either one ignores a press outside the dialog, which would lose a choice or typed text. */
  modal?: "alert" | "form";
  size?: keyof typeof sizes;
  /** Where the focus goes on closing. `true` is what opened the dialog, `false` leaves it to the caller. */
  finalFocus?: (() => HTMLElement | null | boolean) | undefined;
  children: ReactNode;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  modal,
  size = "medium",
  finalFocus,
  children,
}: DialogProps) {
  useEffect(() => {
    // On a phone, it would cover the buttons of the dialog.
    if (open) toasts.close();
  }, [open]);
  return (
    <BaseDialog.Root
      open={open}
      disablePointerDismissal={modal !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          // Without this, a dialog opened from another one has nothing to set it apart.
          forceRender
          className="bg-veil fixed inset-0 z-40 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"
        />
        <BaseDialog.Viewport className="fixed inset-0 z-40 grid overflow-y-auto overscroll-contain sm:place-items-center sm:p-6">
          <BaseDialog.Popup
            role={modal === "alert" ? "alertdialog" : "dialog"}
            finalFocus={finalFocus}
            className={clsx(
              "shadow-pop bg-paper mt-auto w-full max-w-full rounded-t-2xl p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] transition duration-200 ease-out data-ending-style:translate-y-3 data-ending-style:opacity-0 data-starting-style:translate-y-3 data-starting-style:opacity-0 sm:mt-0 sm:rounded-2xl sm:p-6",
              sizes[size],
            )}
          >
            <BaseDialog.Title className="text-xl">{title}</BaseDialog.Title>
            {description && (
              <BaseDialog.Description className="text-muted-foreground mt-1.5 text-pretty">
                {description}
              </BaseDialog.Description>
            )}
            {children}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export const DialogActions = ({ children }: { children: ReactNode }) => (
  <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{children}</div>
);

interface FormDialogProps {
  title: string;
  description?: ReactNode;
  action: string;
  /** What closes it, where "Cancel" could mean the action too. */
  dismiss?: string;
  danger?: boolean;
  pending: boolean;
  /** Why the last attempt changed nothing. */
  problem?: string | undefined;
  finalFocus?: DialogProps["finalFocus"];
  onClose: () => void;
  /** Sends the form, or marks the fields that need attention. */
  onSubmit: () => void;
  children?: ReactNode;
}

/** A question with an answer to send. Without fields, it asks before something that can't be undone. */
export function FormDialog({
  title,
  description,
  action,
  dismiss,
  danger = false,
  pending,
  problem,
  finalFocus,
  onClose,
  onSubmit,
  children,
}: FormDialogProps) {
  const text = useWords(words);
  const form = useRef<HTMLFormElement>(null);

  const { watch, leadsToButton } = useEnter();
  const hold = useCallback(
    (element: HTMLFormElement | null) => {
      form.current = element;
      return watch(element);
    },
    [watch],
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending || (danger && leadsToButton(event.nativeEvent))) return;
    flushSync(onSubmit);
    focusProblem(form.current);
  }

  return (
    <Dialog
      open
      modal={children ? "form" : "alert"}
      onClose={onClose}
      title={title}
      description={description}
      finalFocus={finalFocus}
    >
      <form ref={hold} noValidate onSubmit={submit} className="mt-5 grid grid-cols-1 gap-5">
        {problem && <Alert>{problem}</Alert>}
        {children}
        <DialogActions>
          <Button onClick={onClose}>{dismiss ?? text.cancel}</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} pending={pending}>
            {action}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Moves to the first field that needs attention. */
export const focusProblem = (within: HTMLElement | null) =>
  within?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid]")?.focus();
