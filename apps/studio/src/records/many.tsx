import { labelOf, type Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  askAndRun,
  CheckField,
  FormDialog,
  RadioField,
  SelectField,
  useFormat,
  type Action,
  type Selected,
} from "@repo/ui";
import { Check, Trash2, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { SendBackDialog } from "../content/send-back.tsx";
import { type Titles } from "../fields/describe.ts";
import { canBeEmpty, clearedValue } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { words as ofLists } from "../lists/words.ts";
import { useManyActions } from "../many/site-actions.tsx";
import { choiceIn, useSend, type Choice, type ListNow } from "../many/use-send.ts";
import { words } from "../many/words.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { canInList, canWith } from "./data.ts";
import { RecordFields } from "./record-fields.tsx";
import { changeable, useRecordForm } from "./use-record-form.ts";

interface Options extends ListNow {
  readonly collection: Collection;
  readonly titles: Titles;
  readonly rows: readonly Row[];
  readonly isDeleted: boolean;
  /** They may, and they see all that waits in each of them. */
  readonly canApprove: boolean;
}

/** The rows of this page that somebody chose. */
const shownIn = ({ selection }: Choice, rows: readonly Row[]) =>
  rows.filter(({ id }) =>
    selection.kind === "rows" ? selection.ids.includes(id) : !selection.except.includes(id),
  );

interface ManyRecords {
  readonly bulkActions: ((selected: Selected) => readonly Action[]) | undefined;
  /** The form of what somebody has pressed. */
  readonly dialog: ReactNode;
}

/** What staff can do to many records at once. */
export function useManyRecords(options: Options): ManyRecords {
  const { collection, rows, isDeleted, canApprove } = options;
  const { name, actions, staffScope } = collection;
  const can = canInList(collection);
  const text = useWords(words);
  const { number } = useFormat();
  const send = useSend(options);
  const ofSite = useManyActions(options);
  const [changing, setChanging] = useState<Choice>();
  const [sendingBack, setSendingBack] = useState<Choice>();

  const remove = (forever: boolean) => (choice: Choice) =>
    send(
      {
        call: "records.delete",
        input: { collection: name, forever },
        label: forever ? text.erase : text.delete,
        isForGood: forever,
      },
      choice,
    );
  /** What this page shows of them. The Runtime checks those on other pages. */
  const isForAll = (choice: Choice, fits: (row: Row) => boolean) =>
    shownIn(choice, rows).every(fits);
  const mayDelete = (choice: Choice) =>
    can.delete && isForAll(choice, (row) => canWith(collection, row).delete);
  const inTheBin = (choice: Choice): readonly Action[] => [
    {
      label: text.bringBack,
      icon: <Undo2 aria-hidden />,
      onAction: () =>
        send(
          { call: "records.bring_back", input: { collection: name }, label: text.bringBack },
          choice,
        ),
    },
    {
      label: text.erase,
      icon: <Trash2 aria-hidden />,
      onAction: () => remove(true)(choice),
      asks: {
        kind: "delete",
        question: text.eraseTitle(number(choice.count)),
        consequence: text.eraseWhy,
        confirm: text.erase,
      },
    },
  ];
  const approving = (choice: Choice): readonly Action[] => [
    {
      label: text.approve,
      icon: <Check aria-hidden />,
      onAction: () =>
        send({ call: "records.approve", input: { collection: name }, label: text.approve }, choice),
      asks: {
        kind: "publish",
        question: text.approveTitle(number(choice.count)),
        consequence: text.approveWhy,
        confirm: text.approveConfirm(number(choice.count)),
      },
    },
    { label: text.sendBack, onAction: () => setSendingBack(choice) },
  ];
  const changes = changeable(collection);
  const canChange = can.change && Object.keys(changes).length > 0;
  const inUse = (choice: Choice): readonly Action[] => {
    const chosen = choice.selection.kind === "rows" ? choice.selection.ids : [];
    const seen = rows.filter(({ id }) => chosen.includes(id));
    // Of the rows on other pages, this page doesn't know which buttons fit them.
    const knowsAll = chosen.length > 0 && seen.length === chosen.length;
    return [
      ...ofSite.actionsFor(choice, (one) =>
        staffScope === undefined
          ? !knowsAll || seen.some((row) => row.actions.includes(one))
          : isForAll(choice, (row) => row.actions.includes(one)),
      ),
      ...(canApprove ? approving(choice) : []),
      ...(canChange && isForAll(choice, (row) => canWith(collection, row).change)
        ? [{ label: text.change, onAction: () => setChanging(choice) }]
        : []),
      ...(mayDelete(choice)
        ? [
            {
              label: text.delete,
              icon: <Trash2 aria-hidden />,
              onAction: () => remove(false)(choice),
              asks: {
                kind: "delete",
                question: text.deleteTitle(number(choice.count)),
                consequence: text.deleteRecords,
                confirm: text.deleteConfirm(number(choice.count)),
              },
            } as const,
          ]
        : []),
    ];
  };

  const close = () => setChanging(undefined);
  return {
    bulkActions:
      isDeleted || actions.length || canChange || canApprove || can.delete
        ? choiceIn(options, (choice) =>
            isDeleted ? (mayDelete(choice) ? inTheBin(choice) : []) : inUse(choice),
          )
        : undefined,
    dialog: changing ? (
      <ChangeDialog {...options} fields={changes} choice={changing} onClose={close} />
    ) : sendingBack ? (
      <SendBackDialog
        title={text.sendBackTitle(number(sendingBack.count))}
        consequence={text.sendBackWhy}
        onSend={(note) =>
          send(
            {
              call: "records.send_back",
              input: { collection: name, note },
              label: text.sendingBack,
            },
            sendingBack,
          )
        }
        onClose={() => setSendingBack(undefined)}
      />
    ) : (
      ofSite.dialog
    ),
  };
}

interface ChangeDialogProps extends Options {
  /** Those that somebody can fill in. */
  fields: Fields;
  choice: Choice;
  onClose: () => void;
}

/** Not a name that a site can give to a field. */
const which = "$which";

/**
 * Gives one field the same value in all of them. Nothing is chosen at first, neither the field nor
 * its value, so that nobody writes over many without having said with what.
 */
function ChangeDialog({ fields, choice, onClose, ...options }: ChangeDialogProps) {
  const { collection, titles } = options;
  const text = useWords(words);
  const { yes, no } = useWords(ofLists);
  const { number } = useFormat();
  const send = useSend(options);
  const [name, setName] = useState<string>();
  const [isEmptied, setIsEmptied] = useState(false);
  const field = name === undefined ? undefined : fields[name];
  const shown: Fields = name !== undefined && field && !isEmptied ? { [name]: field } : {};
  const label = name !== undefined && field ? labelOf(name, field) : "";
  const count = number(choice.count);
  const form = useRecordForm({
    fields: shown,
    saved: name === undefined ? {} : { [which]: name },
    required: [which, ...Object.keys(shown)],
    send: async (values) => {
      if (name === undefined || !field) return;
      const change = async (value: Json) => {
        const input = { collection: collection.name, values: { [name]: value } };
        await send({ call: "records.change", input, label: text.changing(label) }, choice);
        onClose();
      };
      if (!isEmptied) return change(values[name] ?? null);
      const consequence = text.emptyWhy;
      const question = text.emptyTitle(label, count);
      await askAndRun(
        { kind: "delete", question, consequence, confirm: text.emptyConfirm(count) },
        () => change(clearedValue(field)),
      );
    },
  });
  const value = name === undefined ? null : form.values[name];
  return (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.changeTitle(count)}
      description={text.changeWhy}
      submit={text.changeConfirm(count)}
    >
      <SelectField
        {...form.field(which)}
        label={text.whichField}
        choices={Object.entries(fields).map(([value, one]) => ({
          value,
          label: labelOf(value, one),
        }))}
        value={name ?? null}
        onChange={(next) => {
          form.discard();
          setIsEmptied(false);
          setName(next ?? undefined);
        }}
      />
      {name === undefined || isEmptied ? null : field?.kind === "boolean" ? (
        <RadioField
          {...form.field(name)}
          label={label}
          choices={[
            { value: "true", label: yes },
            { value: "false", label: no },
          ]}
          value={typeof value === "boolean" ? (value ? "true" : "false") : null}
          onChange={(next) => form.change(name, next === "true")}
        />
      ) : (
        <RecordFields collection={collection.name} fields={shown} form={form} titles={titles} />
      )}
      {field && canBeEmpty(field) && (
        <CheckField
          label={text.empty(label)}
          hint={text.emptyHint}
          value={isEmptied}
          onChange={(next) => {
            form.discard();
            setIsEmptied(next);
          }}
        />
      )}
    </FormDialog>
  );
}
