import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import clsx from "clsx";
import type { ReactNode } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Either one ignores a press outside the dialog, which would lose a choice or typed text. */
  modal?: "alert" | "form";
  size?: keyof typeof sizes;
  /** Where the focus goes on closing. `true` is what opened the dialog, `false` leaves it to the caller. */
  finalFocus?: () => HTMLElement | null | boolean;
  children: ReactNode;
}

const sizes = { medium: "sm:max-w-lg", large: "sm:max-w-2xl", wide: "sm:max-w-5xl" };

/** Escape puts back what staff are moving in a list. It must not close the dialog around it as well. */
const isMoving = ({ target }: Event) =>
  target instanceof Element &&
  target.closest("[aria-roledescription=sortable][aria-pressed=true]") !== null;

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
  return (
    <BaseDialog.Root
      open={open}
      disablePointerDismissal={modal !== undefined}
      onOpenChange={(next, details) => {
        if (details.reason === "escape-key" && isMoving(details.event)) {
          details.cancel();
          // The list needs the key too, or the move goes on.
          details.allowPropagation();
        } else if (!next) onClose();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          // Without this, a dialog opened from another one has nothing to set it apart.
          forceRender
          className="bg-river/50 fixed inset-0 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"
        />
        <BaseDialog.Viewport className="fixed inset-0 grid overflow-y-auto overscroll-contain sm:place-items-center sm:p-6">
          <BaseDialog.Popup
            role={modal === "alert" ? "alertdialog" : "dialog"}
            finalFocus={finalFocus}
            className={clsx(
              "shadow-pop mt-auto w-full max-w-full rounded-t-2xl bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] transition duration-200 ease-out data-ending-style:translate-y-3 data-ending-style:opacity-0 data-starting-style:translate-y-3 data-starting-style:opacity-0 sm:mt-0 sm:rounded-2xl",
              sizes[size],
            )}
          >
            <BaseDialog.Title className="text-lg">{title}</BaseDialog.Title>
            {description && (
              <BaseDialog.Description className="text-muted mt-1.5 text-pretty">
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

export function DialogActions({ children }: { children: ReactNode }) {
  return (
    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{children}</div>
  );
}
