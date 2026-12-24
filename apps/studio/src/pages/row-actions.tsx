import type { StaffCollection } from "@pakshi/staff";
import { Ellipsis, Pencil } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { readLabel } from "../i18n/index.ts";
import type { ListedRecord } from "./use-listed.ts";
import { useRecordAction } from "./use-record-action.ts";

export type Action = StaffCollection["actions"][number];

/** The list refreshes behind a dialog, so the dialog keeps the version that staff opened. */
export type Opened = Omit<ListedRecord, "created"> &
  ({ kind: "edit" } | { kind: "action"; action: Action });

export interface RowProps extends ListedRecord {
  collection: StaffCollection;
  onOpen: (opened: Opened) => void;
}

/** What staff can do with one record, however the list shows it. */
export function useRowActions({ record, title, texts, collection, onOpen }: RowProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const run = useRecordAction(collection, false);
  return {
    actions: collection.actions.filter((action) => action.record),
    problem: run.problem,
    busy: run.isPending,
    /** The action running now, if any. */
    running: run.isPending ? run.variables.action : undefined,
    /** Takes focus once an action has finished, since its button may have gone. */
    heading,
    edit: () => onOpen({ kind: "edit", record, title, texts }),
    start: (action: Action) => {
      run.reset();
      if (Object.keys(action.input).length)
        onOpen({ kind: "action", action, record, title, texts });
      else
        run.mutate(
          { record, action: action.name, input: {} },
          { onSettled: () => heading.current?.focus() },
        );
    },
  };
}

type RowActions = ReturnType<typeof useRowActions>;

export function EditButton({ title, edit }: Pick<RowActions, "edit"> & { title: string }) {
  const { t } = useTranslation();
  return (
    <IconButton label={t("records.editName", { record: title })} onClick={edit}>
      <Pencil aria-hidden />
    </IconButton>
  );
}

export function ActionButtons({ actions, busy, running, start }: RowActions) {
  return actions.map((action) => (
    <Button
      key={action.name}
      pending={running === action.name}
      disabled={busy}
      onClick={() => start(action)}
    >
      {readLabel(action.label)}
    </Button>
  ));
}

/** Keeps the end of a table row short when a site has many actions. */
export function ActionMenu({ title, row }: { title: string; row: RowActions }) {
  const { t } = useTranslation();
  return (
    <Menu
      align="end"
      trigger={
        <IconButton label={t("records.actionsFor", { record: title })} disabled={row.busy}>
          <Ellipsis aria-hidden />
        </IconButton>
      }
    >
      {row.actions.map((action) => (
        <MenuItem key={action.name} onClick={() => row.start(action)}>
          {readLabel(action.label)}
        </MenuItem>
      ))}
    </Menu>
  );
}
