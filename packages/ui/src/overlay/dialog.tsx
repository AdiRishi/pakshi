import {
  Dialog as BaseDialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { askToLeave } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { focusPageIfLost } from "./focus.ts";

interface Closing {
  onOpenChange: (isOpen: boolean) => void;
  /** Whether closing would throw away what somebody typed, so that they are asked first. */
  hasChanges?: boolean;
  /** Whether something is being stored, so that it can't close at all. */
  isBusy?: boolean;
  /** `false` if only something in it can close it, such as signing in. */
  canClose?: boolean;
}

export interface OverlayProps extends Closing {
  isOpen: boolean;
  /** Runs when it is out of sight. */
  onClosed?: () => void;
  title: string;
  description?: ReactNode;
  isWide?: boolean;
  children: ReactNode;
}

/** The one way in which somebody closes something, whichever button or key they use. */
export function closeOverlay({ onOpenChange, hasChanges, isBusy, canClose = true }: Closing) {
  if (isBusy || !canClose) return;
  if (!hasChanges) {
    onOpenChange(false);
    return;
  }
  inBackground(
    askToLeave().then((agrees) => {
      if (agrees) onOpenChange(false);
    }),
  );
}

const rootProps = ({ isOpen, onClosed, ...closing }: Omit<OverlayProps, "title" | "children">) => ({
  // Outside of a form that opens it, whose fields and Enter key are not those of the dialog.
  container: globalThis.document?.body,
  open: isOpen,
  onOpenChange: (next: boolean, { cancel }: { readonly cancel: () => void }) => {
    if (next) {
      closing.onOpenChange(true);
      return;
    }
    if (closing.hasChanges || closing.isBusy || closing.canClose === false) cancel();
    closeOverlay(closing);
  },
  onOpenChangeComplete: (next: boolean) => {
    if (!next) onClosed?.();
  },
});

function useFocusAfter(isOpen: boolean) {
  useEffect(() => (isOpen ? focusPageIfLost : undefined), [isOpen]);
}

const closeClass = "absolute end-3 top-3";

/** Something to do before going on, in the middle of the page. */
export function Dialog({ title, description, isWide, children, ...overlay }: OverlayProps) {
  const { texts } = useUi();
  useFocusAfter(overlay.isOpen);
  return (
    <BaseDialog {...rootProps(overlay)}>
      <DialogBackdrop />
      <DialogContent className={isWide ? "w-[min(48rem,100%-2rem)]" : undefined}>
        <div className="grid gap-1 pe-8">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          {description !== undefined && <DialogDescription>{description}</DialogDescription>}
        </div>
        {children}
        {/* Last, so that the focus begins at what somebody came to do. */}
        {overlay.canClose !== false && (
          <DialogClose
            data-variant="quiet"
            aria-label={texts.close}
            disabled={overlay.isBusy}
            className={closeClass}
          >
            <X aria-hidden />
          </DialogClose>
        )}
      </DialogContent>
    </BaseDialog>
  );
}

/** Something to look at or change beside the page, which stays in view. */
export function SidePanel({ title, description, isWide, children, ...overlay }: OverlayProps) {
  const { texts } = useUi();
  useFocusAfter(overlay.isOpen);
  return (
    <Drawer side="end" {...rootProps(overlay)}>
      <DrawerBackdrop />
      <DrawerContent
        className={`overflow-y-auto after:hidden ${isWide ? "w-[min(40rem,100vw)]" : "w-[min(26rem,100vw)]"} max-w-none`}
      >
        <div className="grid gap-1 pe-8">
          <DrawerTitle className="wrap-anywhere">{title}</DrawerTitle>
          {description !== undefined && <DrawerDescription>{description}</DrawerDescription>}
        </div>
        {children}
        {overlay.canClose !== false && (
          <DrawerClose
            data-variant="quiet"
            aria-label={texts.close}
            disabled={overlay.isBusy}
            className={closeClass}
          >
            <X aria-hidden />
          </DrawerClose>
        )}
      </DrawerContent>
    </Drawer>
  );
}
