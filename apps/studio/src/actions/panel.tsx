import { labelOf, startOf } from "@repo/definition";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { focusProblem } from "../components/dialog.tsx";
import { Alert } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { applyChange } from "../fields/change.ts";
import { type Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import { daysIn, isBlank, type Values } from "../fields/values.ts";
import { SecondStep } from "../money/second-step.tsx";
import { useHasSecondStep } from "../shell/me.ts";
import { useSite, type Action, type Collection } from "../shell/site.ts";

interface ActionsProps {
  collection: Collection;
  area: Exclude<Editing["area"], "accounts">;
  id: string;
  /** What it holds, so that a question can offer a day that is in there. */
  values: Values;
  /** The names of those that fit it now. */
  available: readonly string[];
  language?: string;
  titles: Titles;
  /** The site may have changed it, so read it again. */
  onDone: () => Promise<void>;
}

/**
 * The site's own buttons. A question opens here, beside what somebody needs to read to answer it,
 * and never in a dialog on top of it.
 */
export function Actions({ available, collection, ...props }: ActionsProps) {
  const [open, setOpen] = useState<string>();
  const actions = collection.actions.filter(({ name }) => available.includes(name));
  const current = actions.find(({ name }) => name === open);
  if (current) {
    const close = () => setOpen(undefined);
    const form = (
      <ActionForm
        key={current.name}
        {...props}
        collection={collection}
        action={current}
        onClose={close}
      />
    );
    return current.needsCode ? <SecondStep onClose={close}>{form}</SecondStep> : form;
  }
  return (
    <div className="flex flex-wrap gap-2 lg:flex-col">
      {actions.map((action, index) => (
        <ActionButton
          key={action.name}
          {...props}
          collection={collection}
          action={action}
          isFirst={index === 0}
          onOpen={() => setOpen(action.name)}
        />
      ))}
    </div>
  );
}

type OneAction = Omit<ActionsProps, "available"> & { action: Action };

function useRun({ collection, area, id, language, action, onDone }: OneAction) {
  const { t } = useTranslation();
  const { languages } = useSite();
  return useMutation({
    mutationFn: (input: Values) =>
      api.call(`${area}.run_action`, {
        collection: collection.name,
        id,
        action: action.name,
        language: language ?? languages[0],
        input,
      }),
    onSuccess: async ({ message }) => {
      await onDone();
      toasts.add({ title: message ?? t("actions.done", { action: action.label }) });
    },
    // The record may have changed, and then another button fits it.
    onError: () => onDone(),
  });
}

function ActionButton({
  isFirst,
  onOpen,
  ...props
}: OneAction & { isFirst: boolean; onOpen: () => void }) {
  const { action } = props;
  const run = useRun(props);
  const explain = useExplain();
  const hasSecondStep = useHasSecondStep();
  const asks =
    action.confirm !== null ||
    Object.keys(action.input).length > 0 ||
    (action.needsCode && !hasSecondStep);
  return (
    <>
      <Button
        wraps
        variant={isFirst ? "primary" : "secondary"}
        pending={run.isPending}
        onClick={() => (asks ? onOpen() : run.mutate({}))}
      >
        {action.label}
      </Button>
      {run.error && <Alert>{explain(run.error)}</Alert>}
    </>
  );
}

function ActionForm({ onClose, ...props }: OneAction & { onClose: () => void }) {
  const { collection, area, values: about, action, language, titles } = props;
  const { t } = useTranslation();
  const { languages } = useSite();
  const explain = useExplain();
  const run = useRun(props);
  const form = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(Object.entries(action.input).map(([name, field]) => [name, startOf(field)])),
  );
  const [tries, setTries] = useState(0);
  const missing = Object.entries(action.input).filter(
    ([name, field]) =>
      !("optional" in field && field.optional) && field.kind !== "boolean" && isBlank(values[name]),
  );
  const refused = problemsOf(run.error);
  const editing: Editing = {
    collection: collection.name,
    area,
    language: language ?? languages[0],
    titles,
    problems: tries
      ? new Map([
          ...missing.map(([name, field]) => {
            const problem = { field: name, path: name, label: labelOf(name, field) };
            return [name, { ...problem, message: t("fields.required") }] as const;
          }),
          ...byPath(refused),
        ])
      : new Map(),
    tries,
    readOnly: false,
    days: daysIn(collection.fields, about),
  };

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (run.isPending) return;
    flushSync(() => setTries(tries + 1));
    if (missing.length) focusProblem(form.current);
    else run.mutate(values, { onSuccess: onClose });
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      aria-label={action.label}
      className="ring-line grid grid-cols-1 gap-5 rounded-xl p-4 ring-1"
    >
      <div>
        <h2 className="text-lg">{action.label}</h2>
        {action.confirm && <p className="mt-1 text-pretty">{action.confirm}</p>}
      </div>
      {run.error && refused.length === 0 && <Alert>{explain(run.error)}</Alert>}
      <EditingProvider value={editing}>
        <FieldList
          fields={action.input}
          values={values}
          onChange={(name, change) =>
            setValues((now) => ({ ...now, [name]: applyChange(change, now[name]) }))
          }
        />
      </EditingProvider>
      <div className="flex flex-wrap gap-2">
        <Button wraps type="submit" variant="primary" pending={run.isPending}>
          {action.label}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
