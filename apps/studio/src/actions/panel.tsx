import { StepForm, toast } from "@repo/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { api, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Alert } from "../components/states.tsx";
import { useExplain } from "../errors.ts";
import { daysIn, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { SecondStep } from "../money/second-step.tsx";
import { RecordFields } from "../records/record-fields.tsx";
import { startsOf, useRecordForm } from "../records/use-record-form.ts";
import { useHasSecondStep } from "../shell/me.ts";
import { useSiteLanguageName, type Action, type Collection } from "../shell/site.ts";
import { words } from "./words.ts";

interface ActionsProps {
  collection: Collection;
  id: string;
  language: string;
  live: (Answer<"content.online"> & { revision: string }) | undefined;
  baseRevision: string | null;
  isEdited: boolean;
  onDone: () => Promise<void>;
}

interface Submission {
  action: Action;
  revision: string;
  input: Values;
}

/** An action uses the published translation, even when the editor shows a newer draft. */
export function Actions({
  collection,
  id,
  language,
  live,
  baseRevision,
  isEdited,
  onDone,
}: ActionsProps) {
  const text = useWords(words);
  const languageName = useSiteLanguageName();
  const hasSecondStep = useHasSecondStep();
  const explain = useExplain();
  const [open, setOpen] = useState<{ action: Action; baseRevision: string | null }>();
  const row = live?.languages.find((one) => one.language === language);
  const actions = collection.actions.filter(({ name }) => row?.actions.includes(name));
  const run = useMutation({
    mutationFn: ({ action, revision, input }: Submission) =>
      api.call("content.run_action", {
        collection: collection.name,
        id,
        action: action.name,
        language,
        revision,
        input,
      }),
    onSuccess: ({ message }, { action }) => {
      toast.success(message ?? text.done(action.label));
      setOpen(undefined);
    },
    onSettled: onDone,
  });
  const close = () => {
    run.reset();
    setOpen(undefined);
  };
  if (
    open &&
    (open.baseRevision !== baseRevision || !actions.some(({ name }) => name === open.action.name))
  ) {
    return (
      <div className="grid gap-2">
        <Alert>{text.changed}</Alert>
        <Button variant="quiet" onClick={close}>
          {text.cancel}
        </Button>
      </div>
    );
  }
  if (!live || !row || !actions.length) return null;
  const { revision, titles } = live;
  function press(action: Action) {
    if (
      action.confirm !== null ||
      Object.keys(action.input).length ||
      (action.needsCode && !hasSecondStep)
    ) {
      run.reset();
      setOpen({ action, baseRevision });
    } else run.mutate({ action, revision, input: {} });
  }
  const form = open && (
    <ActionForm
      collection={collection}
      language={language}
      action={open.action}
      values={row.values}
      titles={titles}
      isEdited={isEdited}
      send={async (input) => {
        await run.mutateAsync({ action: open.action, revision, input });
      }}
      onClose={close}
    />
  );
  return (
    <div className="grid gap-2">
      <p className="text-muted-foreground">{text.live(languageName(language))}</p>
      {open ? (
        open.action.needsCode ? (
          <SecondStep onClose={close}>{form}</SecondStep>
        ) : (
          form
        )
      ) : (
        <div className="flex flex-wrap gap-2 lg:flex-col">
          {actions.map((action, index) => (
            <Button
              key={action.name}
              wraps
              variant={index === 0 ? "primary" : "secondary"}
              disabled={isEdited || run.isPending}
              pending={run.isPending && run.variables.action.name === action.name}
              onClick={() => press(action)}
            >
              {action.label}
            </Button>
          ))}
          {run.error && <Alert>{explain(run.error)}</Alert>}
        </div>
      )}
    </div>
  );
}

interface ActionFormProps extends Pick<ActionsProps, "collection" | "language" | "isEdited"> {
  action: Action;
  values: Values;
  titles: Answer<"content.online">["titles"];
  send: (input: Values) => Promise<void>;
  onClose: () => void;
}

function ActionForm({
  collection,
  language,
  action,
  values,
  titles,
  isEdited,
  send,
  onClose,
}: ActionFormProps) {
  const text = useWords(words);
  const { label, input, confirm } = action;
  const form = useRecordForm({ fields: input, saved: startsOf(input), send });
  return (
    <div className="ring-line grid grid-cols-1 gap-3 rounded-xl p-4 ring-1">
      <h2 className="text-lg">{label}</h2>
      <fieldset disabled={isEdited || form.isSaving} className="min-w-0">
        <StepForm
          form={form}
          submit={label}
          needsPerson={confirm === null ? undefined : { kind: "send", consequence: confirm }}
        >
          {confirm && <p className="text-pretty">{confirm}</p>}
          <RecordFields
            area="content"
            collection={collection.name}
            language={language}
            fields={input}
            form={form}
            titles={titles}
            days={daysIn(collection.fields, values)}
          />
        </StepForm>
      </fieldset>
      <Button variant="quiet" disabled={form.isSaving} onClick={onClose}>
        {text.cancel}
      </Button>
    </div>
  );
}
