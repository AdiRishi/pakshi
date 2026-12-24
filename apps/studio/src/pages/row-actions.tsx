import type { PageAction } from "@pakshi/staff";
import { matches } from "@repo/fields/site";
import { Ellipsis, Eye, Pencil } from "lucide-react";
import { useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { keepFocus } from "../components/keep-focus.ts";
import { Menu, MenuItem } from "../components/menu.tsx";
import { readLabel } from "../i18n/index.ts";
import { asksFirst } from "./action-dialog.tsx";
import { usePage } from "./data.ts";
import type { ListedRow } from "./use-listed.ts";
import { usePageAction } from "./use-page-action.ts";

/** The list refreshes behind a dialog, so the dialog keeps the version that staff opened. */
export type Opened = Omit<ListedRow, "created"> &
  (
    | { kind: "row" }
    | { kind: "action"; action: PageAction; heading: RefObject<HTMLElement | null> }
  );

export interface RowProps extends ListedRow {
  onOpen: (opened: Opened) => void;
}

/** What staff can do with one row, however the list shows it. */
export function useRowActions({ row, title, texts, onOpen }: RowProps) {
  const page = usePage();
  const heading = useRef<HTMLHeadingElement>(null);
  const run = usePageAction(false);
  const fromRow = page.actions.filter((action) => action.record);
  return {
    actions: fromRow.filter(({ when }) => !when || matches(when, row)),
    /** Whether any row can have more actions than fit beside it, so that all rows look alike. */
    crowded: fromRow.length > 2,
    problem: run.problem,
    busy: run.isPending,
    /** The action running now, if any. */
    running: run.isPending ? run.variables.action : undefined,
    /** Takes focus once an action has finished, since its button may have gone. */
    heading,
    open: () => onOpen({ kind: "row", row, title, texts }),
    start: (action: PageAction) => {
      run.reset();
      if (asksFirst(action)) onOpen({ kind: "action", action, row, title, texts, heading });
      else
        run.mutate(
          { row, action: action.name, input: {} },
          { onSettled: () => (heading.current ?? document.getElementById("content"))?.focus() },
        );
    },
  };
}

type RowActions = ReturnType<typeof useRowActions>;

export function OpenButton({ title, open }: Pick<RowActions, "open"> & { title: string }) {
  const { t } = useTranslation();
  const { can } = usePage();
  return (
    <IconButton
      label={t(can.update ? "records.editName" : "records.showName", { record: title })}
      onClick={open}
    >
      {can.update ? <Pencil aria-hidden /> : <Eye aria-hidden />}
    </IconButton>
  );
}

export function ActionButtons({ actions, busy, running, start }: RowActions) {
  return actions.map((action) => (
    <Button
      key={action.name}
      ref={keepFocus}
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
        <IconButton
          ref={keepFocus}
          label={t("records.actionsFor", { record: title })}
          disabled={row.busy}
        >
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
