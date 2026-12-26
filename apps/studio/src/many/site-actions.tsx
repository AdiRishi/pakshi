import { FormDialog, useFormat, type Action } from "@repo/ui";
import { useState, type ReactNode } from "react";

import type { Titles } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { SecondStep } from "../money/second-step.tsx";
import { RecordFields } from "../records/record-fields.tsx";
import { startsOf, useRecordForm } from "../records/use-record-form.ts";
import { useHasSecondStep } from "../shell/me.ts";
import { useSite, type Action as SiteAction, type Collection } from "../shell/site.ts";
import { useSend, type Choice, type ListNow } from "./use-send.ts";
import { words } from "./words.ts";

interface Options extends Pick<ListNow, "area"> {
  readonly collection: Collection;
  readonly titles: Titles;
}

function usePress(options: Options) {
  const send = useSend(options);
  const [language] = useSite().languages;
  const { area, collection } = options;
  return ({ name: action, label }: SiteAction, input: Values, choice: Choice) =>
    send(
      {
        call: area === "content" ? "content.run_action" : "records.run_action",
        input: { collection: collection.name, action, language, input },
        label,
      },
      choice,
    );
}

interface SiteActions {
  readonly actionsFor: (choice: Choice, fits: (name: string) => boolean) => readonly Action[];
  /** The form of the one that somebody has pressed. */
  readonly dialog: ReactNode;
}

/** The site's own buttons, for many at once. The Runtime says which of them a button doesn't fit. */
export function useManyActions(options: Options): SiteActions {
  const text = useWords(words);
  const { number } = useFormat();
  const hasSecondStep = useHasSecondStep();
  const press = usePress(options);
  const [open, setOpen] = useState<{ action: SiteAction; choice: Choice }>();
  const close = () => setOpen(undefined);
  const form = open && <ActionForm {...options} {...open} onClose={close} />;
  return {
    actionsFor: (choice, fits) =>
      options.collection.actions
        .filter(({ name }) => fits(name))
        .map((action) => {
          const { label, input, needsCode, confirm } = action;
          if (Object.keys(input).length || (needsCode && !hasSecondStep))
            return { label, onAction: () => setOpen({ action, choice }) };
          return {
            label,
            onAction: () => press(action, {}, choice),
            asks: {
              kind: "send",
              question: text.pressTitle(label, number(choice.count)),
              consequence: confirm ?? text.pressWhy,
              confirm: label,
            },
          };
        }),
    dialog: open?.action.needsCode ? <SecondStep onClose={close}>{form}</SecondStep> : form,
  };
}

interface ActionFormProps extends Options {
  action: SiteAction;
  choice: Choice;
  onClose: () => void;
}

function ActionForm({ action, choice, onClose, ...options }: ActionFormProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const { label, confirm, input } = action;
  const press = usePress(options);
  const form = useRecordForm({
    fields: input,
    saved: startsOf(input),
    send: async (values) => {
      await press(action, values, choice);
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.pressTitle(label, number(choice.count))}
      submit={label}
      needsPerson={{ kind: "send", consequence: confirm ?? text.pressWhy }}
    >
      <RecordFields
        collection={options.collection.name}
        area={options.area === "content" ? "content" : "records"}
        fields={input}
        form={form}
        titles={options.titles}
      />
    </FormDialog>
  );
}
