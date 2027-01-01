import { FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";
import clsx from "clsx";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useUi } from "../app/context.ts";
import { TheirChange, type FieldProps } from "./field.tsx";
import { useSaving } from "./saving.tsx";
import {
  DiscardsContext,
  findUnreadable,
  IsReceivingContext,
  ReceivingContext,
  TriedContext,
} from "./unreadable.tsx";
import { useEnter } from "./use-enter.ts";
import type { FormHandle } from "./use-form.ts";

interface FormProps {
  form: FormHandle;
  children: ReactNode;
}

/** The fields of a form on a page. The `Page` around it saves it with everything else there. */
export function Form({ form, children }: FormProps) {
  const { texts } = useUi();
  const { report, forget, saveAll } = useSaving();
  const { id } = form;
  // Before a form with this ID reports itself from another place of the page.
  useLayoutEffect(() => () => forget(id), [forget, id]);
  return (
    <FormElement form={form} onForm={report} onSubmit={saveAll} isPanel>
      {children}
      {/* The button that saves is outside. Without one in here, Enter in a field does nothing. */}
      <button type="submit" hidden aria-label={texts.form.save} />
    </FormElement>
  );
}

interface FormElementProps extends FormProps {
  /** Hears of every change, with a check that also knows what the fields can't read. */
  onForm?: (form: FormHandle) => void;
  onSubmit: (form: FormHandle) => void;
  /** Its button sends, deletes or moves money, so Enter in a field only leads to the button. */
  isSerious?: boolean;
  isPanel?: boolean;
}

// The sticky save bar can cover a control the browser considers visible.
function focusMistake(control: HTMLElement) {
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: "center", inline: "nearest" });
}

/** A form for whoever has a button for it, such as `FormDialog`. */
export function FormElement({
  form,
  onForm,
  onSubmit,
  isSerious = false,
  isPanel = false,
  children,
}: FormElementProps) {
  const element = useRef<HTMLFormElement>(null);
  const { watch, leadsToButton } = useEnter();
  const [hasTried, setHasTried] = useState(false);
  const [discards, setDiscards] = useState(0);
  const { id, refusals, isSaving } = form;
  const [pending, setPending] = useState<readonly (() => void)[]>([]);
  const receive = useCallback((cancel: () => void) => {
    setPending((now) => [...now, cancel]);
    return () => setPending((now) => now.filter((other) => other !== cancel));
  }, []);

  const complete = useMemo<FormHandle>(
    () => ({
      ...form,
      isReceiving: form.isReceiving || pending.length > 0,
      discard() {
        for (const cancel of pending) cancel();
        form.discard();
        setDiscards((count) => count + 1);
      },
      check() {
        const isRight = form.check();
        const unreadable = findUnreadable(element.current);
        if (unreadable) {
          setHasTried(true);
          if (isRight) focusMistake(unreadable);
        }
        return isRight && !unreadable;
      },
    }),
    [form, pending],
  );
  // Before the browser draws, so that an agent finds the button that saves right after its change.
  useLayoutEffect(() => onForm?.(complete), [onForm, complete]);
  useEffect(() => {
    if (!refusals || isSaving) return;
    const invalid = element.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    if (invalid) focusMistake(invalid);
  }, [refusals, isSaving]);

  const hold = useCallback(
    (form: HTMLFormElement | null) => {
      element.current = form;
      return watch(form);
    },
    [watch],
  );
  return (
    <form
      ref={hold}
      id={id}
      tabIndex={-1}
      noValidate
      className={clsx("grid grid-cols-[minmax(0,1fr)] gap-5 outline-none", isPanel && "ui-panel")}
      onSubmit={(event) => {
        event.preventDefault();
        // A form in a dialog lies in the form that opened it, as React sees it.
        event.stopPropagation();
        if (complete.isReceiving) return;
        if (!isSerious || !leadsToButton(event.nativeEvent)) onSubmit(complete);
      }}
    >
      <ReceivingContext value={receive}>
        <IsReceivingContext value={complete.isReceiving}>
          <TriedContext value={hasTried}>
            <DiscardsContext value={discards}>{children}</DiscardsContext>
          </TriedContext>
        </IsReceivingContext>
      </ReceivingContext>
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

interface GroupFieldProps extends Pick<
  FieldProps<never>,
  "label" | "hint" | "error" | "isRequired" | "onTakeTheirs"
> {
  children: ReactNode;
}

/** A field that consists of several controls, such as a list of links. */
export function GroupField({
  label,
  hint,
  error,
  isRequired = false,
  onTakeTheirs,
  children,
}: GroupFieldProps) {
  const id = useId();
  return (
    <fieldset
      aria-labelledby={id}
      // The focus goes here if this is the first field that needs attention.
      {...(error !== undefined && {
        "aria-invalid": true,
        "aria-errormessage": `${id}-error`,
        tabIndex: -1,
      })}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5"
    >
      <p id={id} data-slot="field-label" data-needed={isRequired || undefined}>
        {label}
      </p>
      {children}
      {hint !== undefined && <p className="text-muted-foreground text-xs">{hint}</p>}
      {error !== undefined && (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </p>
      )}
      <TheirChange onTakeTheirs={onTakeTheirs} />
    </fieldset>
  );
}
