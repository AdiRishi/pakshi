import { useEffect, useRef, type ReactNode } from "react";

import type { NeedsPerson } from "../actions/action.ts";
import { SubmitButton } from "../actions/button.tsx";
import { inBackground } from "../app/in-background.ts";
import { FormElement } from "./form.tsx";
import type { FormHandle } from "./use-form.ts";

interface StepFormProps {
  form: FormHandle;
  /** What the button does, such as "Sign in". */
  submit: string;
  needsPerson?: NeedsPerson | undefined;
  /** Puts the focus into its first field, for a step that somebody came to with a press. */
  takesFocus?: boolean;
  children: ReactNode;
}

/** A form with a button of its own, where nothing else is on the page, such as signing in. */
export function StepForm({
  form,
  submit,
  needsPerson,
  takesFocus = false,
  children,
}: StepFormProps) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Whoever reads what stands above it stays there.
    if (takesFocus) element.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [takesFocus]);

  async function send(complete: FormHandle) {
    if (!form.isSaving && complete.check()) await complete.send();
  }

  return (
    <div ref={element}>
      <FormElement
        form={form}
        isSerious={needsPerson !== undefined}
        onSubmit={(complete) => inBackground(send(complete))}
      >
        {form.problem !== undefined && (
          <p role="alert" className="text-destructive">
            {form.problem}
          </p>
        )}
        {children}
        <SubmitButton label={submit} isBusy={form.isSaving} needsPerson={needsPerson} />
      </FormElement>
    </div>
  );
}
