import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Requires an explicit choice, so pressing outside the dialog does nothing. */
  modal?: "alert";
  children: ReactNode;
}

export function Dialog({ open, onClose, title, description, modal, children }: DialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      disablePointerDismissal={modal === "alert"}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="bg-river/50 fixed inset-0 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseDialog.Viewport className="fixed inset-0 grid overflow-y-auto overscroll-contain sm:place-items-center sm:p-6">
          <BaseDialog.Popup
            role={modal === "alert" ? "alertdialog" : "dialog"}
            className="shadow-pop mt-auto w-full max-w-full rounded-t-2xl bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] transition duration-200 ease-out data-ending-style:translate-y-3 data-ending-style:opacity-0 data-starting-style:translate-y-3 data-starting-style:opacity-0 sm:mt-0 sm:max-w-lg sm:rounded-2xl"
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
