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
import type { ReactNode } from "react";

import { ask } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";

export interface OverlayProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Runs when it is out of sight. */
  onClosed?: () => void;
  title: string;
  description?: ReactNode;
  /** Escape, or a press beside it, asks before it throws away what somebody typed. */
  hasChanges?: boolean;
  isWide?: boolean;
  children: ReactNode;
}

function useOverlay({
  isOpen,
  onOpenChange,
  onClosed,
  hasChanges = false,
}: Pick<OverlayProps, "isOpen" | "onOpenChange" | "onClosed" | "hasChanges">) {
  const { texts } = useUi();
  return {
    // Outside of a form that opens it, whose fields and Enter key are not those of the dialog.
    container: globalThis.document?.body,
    open: isOpen,
    onOpenChange: (next: boolean) => onOpenChange(next),
    onOpenChangeComplete: (next: boolean) => {
      if (!next) onClosed?.();
    },
    dismissible: !hasChanges,
    onDismissAttempt: () => {
      inBackground(
        ask(texts.leave).then((agrees) => {
          if (agrees) onOpenChange(false);
        }),
      );
    },
  };
}

const closeClass = "absolute end-3 top-3";

/** Something to do before going on, in the middle of the page. */
export function Dialog({ title, description, isWide, children, ...overlay }: OverlayProps) {
  const { texts } = useUi();
  return (
    <BaseDialog {...useOverlay(overlay)}>
      <DialogBackdrop />
      <DialogContent className={isWide ? "w-[min(48rem,100%-2rem)]" : undefined}>
        <div className="grid gap-1 pe-8">
          <DialogTitle>{title}</DialogTitle>
          {description !== undefined && <DialogDescription>{description}</DialogDescription>}
        </div>
        <DialogClose data-variant="quiet" aria-label={texts.close} className={closeClass}>
          <X aria-hidden />
        </DialogClose>
        {children}
      </DialogContent>
    </BaseDialog>
  );
}

/** Something to look at or change beside the page, which stays in view. */
export function SidePanel({ title, description, isWide, children, ...overlay }: OverlayProps) {
  const { texts } = useUi();
  return (
    <Drawer side="end" {...useOverlay(overlay)}>
      <DrawerBackdrop />
      <DrawerContent
        className={`overflow-y-auto ${isWide ? "w-[min(40rem,100vw)]" : "w-[min(26rem,100vw)]"} max-w-none`}
      >
        <div className="grid gap-1 pe-8">
          <DrawerTitle>{title}</DrawerTitle>
          {description !== undefined && <DrawerDescription>{description}</DrawerDescription>}
        </div>
        <DrawerClose data-variant="quiet" aria-label={texts.close} className={closeClass}>
          <X aria-hidden />
        </DrawerClose>
        {children}
      </DrawerContent>
    </Drawer>
  );
}
