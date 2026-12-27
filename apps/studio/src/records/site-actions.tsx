import { FormDialog, toast, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { api } from "../api.ts";
import type { Titles } from "../fields/describe.ts";
import { daysIn, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { SecondStep } from "../money/second-step.tsx";
import { useHasSecondStep } from "../shell/me.ts";
import { useSite, type Action as SiteAction, type Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { RecordFields } from "./record-fields.tsx";
import { startsOf, useRecordForm } from "./use-record-form.ts";
import { words } from "./words.ts";

interface Options {
  collection: Collection;
  record: SavedRecord;
  titles: Titles;
}

interface SiteActions {
  readonly actions: readonly Action[];
  /** The form of the one that somebody has pressed. */
  readonly dialog: ReactNode;
}

export const actionFits = (record: SavedRecord, action: SiteAction) =>
  record.deletedAt === null && record.actions.includes(action.name);

function useRun({ collection, record }: Options) {
  const { actionDone } = useWords(words);
  const [language] = useSite().languages;
  const client = useQueryClient();
  return async (action: SiteAction, input: Values) => {
    try {
      const { message } = await api.call("records.run_action", {
        collection: collection.name,
        id: record.id,
        version: record.version,
        action: action.name,
        language,
        input,
      });
      toast.success(message ?? actionDone(action.label));
    } finally {
      // The record may have changed, and then another button fits it.
      await refreshRecords(client);
    }
  };
}

/**
 * The site's own buttons that fit a record now. One that asks for something opens a form beside the
 * page, so that somebody still sees what they need to answer it.
 */
export function useSiteActions(options: Options): SiteActions {
  const { collection, record } = options;
  const run = useRun(options);
  const hasSecondStep = useHasSecondStep();
  const [open, setOpen] = useState<string>();
  const close = () => setOpen(undefined);
  const current = collection.actions.find(({ name }) => name === open);
  return {
    actions: collection.actions
      .filter((action) => actionFits(record, action))
      .map((action): Action => {
        const { name, label, confirm, input, needsCode } = action;
        if (Object.keys(input).length || (needsCode && !hasSecondStep)) {
          return { label, onAction: () => setOpen(name) };
        }
        return {
          label,
          onAction: () => run(action, {}),
          ...(confirm !== null && {
            asks: { kind: "send", question: `${label}?`, consequence: confirm, confirm: label },
          }),
        };
      }),
    dialog: current && <ActionDialog {...options} action={current} onClose={close} />,
  };
}

interface ActionFormProps extends Options {
  action: SiteAction;
  request?: { initial: Values; onDone: () => void };
  onClose: () => void;
}

export function ActionDialog({ action, request, onClose, ...options }: ActionFormProps) {
  const { collection, record, titles } = options;
  const { label, input } = action;
  const target = `${collection.label} · ${record.title || record.id}`;
  const confirm = action.confirm ?? (request && target);
  const run = useRun(options);
  const form = useRecordForm({
    fields: input,
    saved: { ...startsOf(input), ...request?.initial },
    send: async (values) => {
      await run(action, values);
      request?.onDone();
      onClose();
    },
  });
  const dialog = (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={label}
      description={action.confirm === null ? undefined : target}
      submit={label}
      needsPerson={confirm === undefined ? undefined : { kind: "send", consequence: confirm }}
    >
      <RecordFields
        collection={collection.name}
        fields={input}
        form={form}
        titles={titles}
        days={daysIn(collection.fields, record.values)}
      />
    </FormDialog>
  );
  return action.needsCode ? <SecondStep onClose={onClose}>{dialog}</SecondStep> : dialog;
}
