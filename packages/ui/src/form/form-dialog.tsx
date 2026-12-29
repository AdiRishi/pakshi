import { toast } from "@ui-sdk/react/toast";
import { useRef } from "react";

import type { NeedsPerson } from "../actions/action.ts";
import { Button, SubmitButton } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { closeOverlay, Dialog, SidePanel, type OverlayProps } from "../overlay/dialog.tsx";
import { FormElement } from "./form.tsx";
import type { FormHandle } from "./use-form.ts";

interface FormDialogProps extends Omit<OverlayProps, "hasChanges" | "isBusy" | "onClosed"> {
  form: FormHandle;
  /** What the button does, such as "Add product". Without it, the dialog can only be closed. */
  submit: string | undefined;
  /**
   * Says that it is done, such as "Product added", and closes. A step with another one after it has
   * none, and stays until `save` has made the app show that one.
   */
  done?: string;
  /** For a form that deletes, sends, publishes or moves money. */
  needsPerson?: NeedsPerson | undefined;
  /** From the side, for a form that somebody fills in while they look at the page. */
  isBeside?: boolean;
}

/** A form over the page. */
export function FormDialog({
  form,
  submit,
  done,
  needsPerson,
  isBeside = false,
  children,
  ...overlay
}: FormDialogProps) {
  const { texts } = useUi();
  const Overlay = isBeside ? SidePanel : Dialog;
  const { hasChanges, isSaving: isBusy } = form;

  const button = useRef<HTMLButtonElement>(null);
  // Two submit events can arrive before React renders the busy button.
  const sending = useRef(false);

  async function save(complete: FormHandle) {
    if (submit === undefined || sending.current || isBusy || !complete.check()) return;
    sending.current = true;
    try {
      button.current?.focus();
      if (!(await complete.send()) || done === undefined) return;
      toast.success(done);
      overlay.onOpenChange(false);
    } finally {
      sending.current = false;
    }
  }

  return (
    <Overlay {...overlay} hasChanges={hasChanges} isBusy={isBusy} onClosed={form.reset}>
      <FormElement
        form={form}
        isSerious={needsPerson !== undefined}
        onSubmit={(complete) => inBackground(save(complete))}
      >
        <div className="contents" inert={isBusy}>
          {children}
        </div>
        {form.problem !== undefined && (
          <p role="alert" className="text-destructive">
            {form.problem}
          </p>
        )}
        {needsPerson && <p>{needsPerson.consequence}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            label={submit === undefined ? texts.close : texts.cancel}
            isDisabled={isBusy}
            onAction={() =>
              closeOverlay({ onOpenChange: overlay.onOpenChange, hasChanges, isBusy })
            }
          />
          {submit !== undefined && (
            <SubmitButton ref={button} label={submit} isBusy={isBusy} needsPerson={needsPerson} />
          )}
        </div>
      </FormElement>
    </Overlay>
  );
}
