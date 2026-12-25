import { FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";
import { useEffect, useMemo, useRef, type ReactNode } from "react";

import { useSaving } from "./saving.tsx";
import { findUnreadable } from "./unreadable.tsx";
import type { FormHandle } from "./use-form.ts";

interface FormProps {
  form: FormHandle;
  /** For a form with a button of its own. A form on a page is saved with everything else there. */
  onSubmit?: (form: FormHandle) => void;
  children: ReactNode;
}

/** The fields of a form. On a page it stands in `Saving`, and `FormDialog` has one itself. */
export function Form({ form, onSubmit, children }: FormProps) {
  const element = useRef<HTMLFormElement>(null);
  const saving = useSaving();
  const { report, forget } = (onSubmit ? null : saving) ?? {};
  const { id, refusals } = form;

  const complete = useMemo<FormHandle>(
    () => ({
      ...form,
      check() {
        const isRight = form.check();
        const unreadable = findUnreadable(element.current);
        if (isRight) unreadable?.focus();
        return isRight && !unreadable;
      },
    }),
    [form],
  );
  useEffect(() => report?.(complete), [report, complete]);
  useEffect(() => () => forget?.(id), [forget, id]);
  useEffect(() => {
    if (refusals) element.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [refusals]);

  return (
    <form
      ref={element}
      id={id}
      tabIndex={-1}
      noValidate
      className="grid gap-5 outline-none"
      onSubmit={(event) => {
        event.preventDefault();
        // A form in a dialog lies in the form that opened it, as React sees it.
        event.stopPropagation();
        if (onSubmit) onSubmit(complete);
        else saving?.saveAll();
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
