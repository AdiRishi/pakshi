import { StaffRefusal } from "@repo/staff-client";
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
import { useAttempt } from "./use-attempt.ts";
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

function useRun({ collection, record }: Options, onClose?: () => void) {
  const { actionDone } = useWords(words);
  const [language] = useSite().languages;
  const client = useQueryClient();
  const attempt = useAttempt(collection);
  return async (action: SiteAction, input: Values) => {
    try {
      const done = await attempt(record, () =>
        api.call("records.run_action", {
          collection: collection.name,
          id: record.id,
          version: record.version,
          action: action.name,
          language,
          input,
        }),
      );
      onClose?.();
      if (done) toast.success(done.value.message ?? actionDone(action.label));
    } catch (error) {
      if (!(error instanceof StaffRefusal) || error.code !== "not_allowed") throw error;
      onClose?.();
      toast.error(error.message);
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
export function useSiteActions(options: Options, isEdited = false): SiteActions {
  const { collection, record } = options;
  const run = useRun(options);
  const hasSecondStep = useHasSecondStep();
  const [open, setOpen] = useState<Options & { action: SiteAction }>();
  const close = () => setOpen(undefined);
  const current = collection.actions.find(({ name }) => name === open?.action.name);
  return {
    actions: collection.actions
      .filter((action) => actionFits(record, action))
      .map((action): Action => {
        const { label, confirm, input, needsCode } = action;
        if (Object.keys(input).length || (needsCode && !hasSecondStep)) {
          return { label, isDisabled: isEdited, onAction: () => setOpen({ ...options, action }) };
        }
        return {
          label,
          isDisabled: isEdited,
          onAction: () => run(action, {}),
          ...(confirm !== null && {
            asks: { kind: "send", question: `${label}?`, consequence: confirm, confirm: label },
          }),
        };
      }),
    dialog: open && current && (
      <ActionDialog
        {...open}
        isStale={
          isEdited ||
          open.collection.name !== collection.name ||
          open.record.id !== record.id ||
          open.record.version !== record.version ||
          !actionFits(record, current)
        }
        onClose={close}
      />
    ),
  };
}

interface ActionDialogProps extends Options {
  action: SiteAction;
  initial?: Values;
  isStale?: boolean;
  onClose: () => void;
}

export function ActionDialog({ action, initial, isStale, onClose, ...options }: ActionDialogProps) {
  const text = useWords(words);
  const { collection, record, titles } = options;
  const { label, input } = action;
  const target = `${collection.label} · ${record.title || record.id}`;
  const consequence = action.confirm ?? (initial && target);
  const run = useRun(options, onClose);
  const form = useRecordForm({
    fields: input,
    saved: { ...startsOf(input), ...initial },
    send: (values) => run(action, values),
  });
  const dialog = (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={isStale ? { ...form, problem: text.actionChanged } : form}
      title={label}
      description={action.confirm === null ? undefined : target}
      submit={isStale ? undefined : label}
      needsPerson={isStale || consequence === undefined ? undefined : { kind: "send", consequence }}
    >
      <fieldset disabled={isStale} className="contents">
        <RecordFields
          collection={collection.name}
          fields={input}
          form={form}
          titles={titles}
          days={daysIn(collection.fields, record.values)}
        />
      </fieldset>
    </FormDialog>
  );
  return action.needsCode ? <SecondStep onClose={onClose}>{dialog}</SecondStep> : dialog;
}
