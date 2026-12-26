import type { Fields } from "@repo/definition";
import { FormDialog, SelectField, useFormat, type Action, type Selected } from "@repo/ui";
import { Trash2, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { nameOf, type Titles } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { mainFilter } from "../lists/main-filter.ts";
import { useManyActions } from "../many/site-actions.tsx";
import { useSend, type ChosenIn } from "../many/use-send.ts";
import { words } from "../many/words.ts";
import type { Row } from "./columns.tsx";
import { RecordFields } from "./record-fields.tsx";
import { editable, startsOf, useRecordForm } from "./use-record-form.ts";

interface Options extends ChosenIn {
  readonly titles: Titles;
  readonly rows: readonly Row[];
  readonly isDeleted: boolean;
}

interface ManyRecords {
  readonly bulkActions: ((selected: Selected) => readonly Action[]) | undefined;
  /** The form of what somebody has pressed. */
  readonly dialog: ReactNode;
}

/** What staff can do to many records at once. */
export function useManyRecords(options: Options): ManyRecords {
  const { collection, rows, isDeleted } = options;
  const { name, can, actions, fields } = collection;
  const text = useWords(words);
  const { number } = useFormat();
  const send = useSend(options);
  const ofSite = useManyActions(options);
  const [changing, setChanging] = useState<Selected>();

  const remove = (forever: boolean) => (selected: Selected) =>
    send(
      {
        call: "records.delete",
        input: { collection: name, forever },
        label: forever ? text.erase : text.delete,
      },
      selected,
    );
  const inTheBin = (selected: Selected): readonly Action[] => [
    {
      label: text.bringBack,
      icon: <Undo2 aria-hidden />,
      onAction: () =>
        send(
          { call: "records.bring_back", input: { collection: name }, label: text.bringBack },
          selected,
        ),
    },
    {
      label: text.erase,
      icon: <Trash2 aria-hidden />,
      onAction: () => remove(true)(selected),
      asks: {
        kind: "delete",
        question: text.eraseTitle(number(selected.count)),
        consequence: text.eraseWhy,
        confirm: text.erase,
      },
    },
  ];
  const changes = editable(fields);
  const canChange = can.change && Object.keys(changes).length > 0;
  const inUse = (selected: Selected): readonly Action[] => {
    const chosen = selected.selection.kind === "rows" ? selected.selection.ids : [];
    const seen = rows.filter(({ id }) => chosen.includes(id));
    // Of the rows on other pages, this page doesn't know which buttons fit them.
    const knowsAll = chosen.length > 0 && seen.length === chosen.length;
    return [
      ...ofSite.actionsFor(
        selected,
        (one) => !knowsAll || seen.some((row) => row.actions.includes(one)),
      ),
      ...(canChange ? [{ label: text.change, onAction: () => setChanging(selected) }] : []),
      ...(can.delete
        ? [
            {
              label: text.delete,
              icon: <Trash2 aria-hidden />,
              onAction: () => remove(false)(selected),
              asks: {
                kind: "delete",
                question: text.deleteTitle(number(selected.count)),
                consequence: text.deleteRecords,
                confirm: text.deleteConfirm(number(selected.count)),
              },
            } as const,
          ]
        : []),
    ];
  };

  const close = () => setChanging(undefined);
  return {
    bulkActions: isDeleted
      ? inTheBin
      : actions.length || canChange || can.delete
        ? inUse
        : undefined,
    dialog: changing ? (
      <ChangeDialog {...options} fields={changes} selected={changing} onClose={close} />
    ) : (
      ofSite.dialog
    ),
  };
}

interface ChangeDialogProps extends Options {
  /** Those that somebody can fill in. */
  fields: Fields;
  selected: Selected;
  onClose: () => void;
}

/** Gives one field the same value in all of them. */
function ChangeDialog({ fields, selected, onClose, ...options }: ChangeDialogProps) {
  const { collection, titles } = options;
  const text = useWords(words);
  const { number } = useFormat();
  const send = useSend(options);
  const [name, setName] = useState(() => {
    const names = Object.keys(fields);
    const main = mainFilter(collection)?.[0];
    return names.find((one) => one === main) ?? names[0] ?? "";
  });
  const field = fields[name];
  const shown: Fields = field ? { [name]: field } : {};
  const count = number(selected.count);
  const form = useRecordForm({
    fields: shown,
    saved: startsOf(shown),
    send: async (values) => {
      const input = { collection: collection.name, values: { [name]: values[name] ?? null } };
      await send(
        { call: "records.change", input, label: text.changing(field ? nameOf(name, field) : name) },
        selected,
      );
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
      title={text.changeTitle(count)}
      description={text.changeWhy}
      submit={text.changeConfirm(count)}
    >
      <SelectField
        label={text.whichField}
        choices={Object.entries(fields).map(([value, one]) => ({
          value,
          label: nameOf(value, one),
        }))}
        value={name}
        onChange={(next) => setName(next ?? name)}
      />
      <RecordFields collection={collection.name} fields={shown} form={form} titles={titles} />
    </FormDialog>
  );
}
