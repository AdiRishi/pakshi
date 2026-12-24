import type { Arrange } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { toasts } from "../components/toasts.tsx";
import { overviewQuery } from "./data.ts";

const mutationKey = ["arrange"];

interface Item {
  id: string;
  title: string;
}

interface ArrangeListProps<Listed extends Item> {
  kind: Arrange["kind"];
  items: readonly Listed[];
  /** Sits beside a row. */
  action?: (item: Listed) => ReactNode;
}

/** Saves each move at once, and shows it before the shop has answered. */
export function ArrangeList<Listed extends Item>({
  kind,
  items,
  action,
}: ArrangeListProps<Listed>) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const arrange = useMutation({
    mutationKey,
    // The shop must hear of quick moves in the order staff made them.
    scope: { id: "arrange" },
    mutationFn: (ids: readonly string[]) => api.commerce("arrange", { kind, ids }),
    async onMutate(ids) {
      await client.cancelQueries({ queryKey: overviewQuery.queryKey });
      client.setQueryData(overviewQuery.queryKey, (overview) => {
        if (!overview) return overview;
        const place = (item: Item) => ids.indexOf(item.id);
        const moved = overview[kind]
          .filter((item) => ids.includes(item.id))
          .toSorted((left, right) => place(left) - place(right));
        const rest = overview[kind].filter((item) => !ids.includes(item.id));
        return { ...overview, [kind]: [...moved, ...rest] };
      });
    },
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("store.arrange.failed"),
        description: describeError(t, error),
      }),
    async onSettled() {
      // Before the last move is saved, the shop's own list would undo it on screen.
      if (client.isMutating({ mutationKey }) === 1)
        await client.invalidateQueries({ queryKey: overviewQuery.queryKey });
    },
  });
  return (
    <div className="-ml-2.5">
      <SortableList
        items={items.map((item) => ({ key: item.id, item }))}
        nameOf={({ item }) => item.title}
        disabled={false}
        onChange={(next) => arrange.mutate(next.map(({ key }) => key))}
      >
        {({ key, item }) => (
          <SortableRow
            key={key}
            id={key}
            name={item.title}
            disabled={false}
            summary={<span className="min-w-0 flex-1 truncate text-base">{item.title}</span>}
            action={action?.(item)}
          />
        )}
      </SortableList>
    </div>
  );
}

/** A button that opens the list of these, for staff to put them in order. */
export function ArrangeButton({ kind, items }: Omit<ArrangeListProps<Item>, "action">) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (items.length < 2) return null;
  const close = () => setOpen(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("store.arrange.open")}</Button>
      {open && (
        <Dialog
          open
          onClose={close}
          title={t("store.arrange.open")}
          description={t("store.arrange.help")}
        >
          <div className="mt-4">
            <ArrangeList kind={kind} items={items} />
          </div>
          <DialogActions>
            <Button onClick={close}>{t("store.arrange.done")}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
