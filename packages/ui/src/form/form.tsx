import { FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useSaving } from "./saving.tsx";
import { findUnreadable } from "./unreadable.tsx";
import type { FormHandle } from "./use-form.ts";

interface FormProps {
  form: FormHandle;
  children: ReactNode;
}

/** The fields of a form on a page. The `Page` around it saves it with everything else there. */
export function Form({ form, children }: FormProps) {
  const { report, forget, saveAll } = useSaving();
  const { id } = form;
  // Before a form with this ID reports itself from another place of the page.
  useLayoutEffect(() => () => forget(id), [forget, id]);
  return (
    <FormElement form={form} onForm={report} onSubmit={saveAll}>
      {children}
    </FormElement>
  );
}

interface FormElementProps extends FormProps {
  /** Hears of every change, with a check that also knows what the fields can't read. */
  onForm?: (form: FormHandle) => void;
  onSubmit: (form: FormHandle) => void;
}

/** A form for whoever has a button for it, such as `FormDialog`. */
export function FormElement({ form, onForm, onSubmit, children }: FormElementProps) {
  const element = useRef<HTMLFormElement>(null);
  const [hasTried, setHasTried] = useState(false);
  const { id, refusals } = form;

  const complete = useMemo<FormHandle>(
    () => ({
      ...form,
      check() {
        const isRight = form.check();
        const unreadable = findUnreadable(element.current);
        if (unreadable) setHasTried(true);
        if (isRight) unreadable?.focus();
        return isRight && !unreadable;
      },
    }),
    [form],
  );
  // Before the browser draws, so that an agent finds the button that saves right after its change.
  useLayoutEffect(() => onForm?.(complete), [onForm, complete]);
  useEffect(() => {
    if (refusals) element.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [refusals]);

  return (
    <form
      ref={element}
      id={id}
      tabIndex={-1}
      noValidate
      data-tried={hasTried || undefined}
      className="grid grid-cols-[minmax(0,1fr)] gap-5 outline-none"
      onSubmit={(event) => {
        event.preventDefault();
        // A form in a dialog lies in the form that opened it, as React sees it.
        event.stopPropagation();
        onSubmit(complete);
      }}
    >
      {children}
    </form>
  );
}

interface FieldsProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}

/** Fields that belong together, under a title. */
export const Fields = ({ title, description, children }: FieldsProps) => (
  <FieldSet>
    <FieldLegend className="text-base">{title}</FieldLegend>
    {description !== undefined && (
      <p className="text-muted-foreground -mt-1 max-w-prose text-pretty">{description}</p>
    )}
    <FieldGroup>{children}</FieldGroup>
  </FieldSet>
);

/** Short fields beside each other, where they fit. */
export const FieldRow = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-start gap-4">
    {children}
  </div>
);
