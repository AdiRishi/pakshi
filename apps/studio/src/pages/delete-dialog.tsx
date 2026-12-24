import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { readLabel } from "../i18n/index.ts";
import { usePage } from "./data.ts";
import { pagesKey } from "./queries.ts";
import type { ListedRow } from "./use-listed.ts";

interface DeleteDialogProps {
  /** The row as staff opened it. */
  opened: Pick<ListedRow, "row" | "title">;
  onCancel: () => void;
  onDeleted: () => void;
}

export function DeleteDialog({ opened: { row, title }, onCancel, onDeleted }: DeleteDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const page = usePage();
  const deleted = useRef(false);
  const { id, version } = row;
  const remove = useMutation({
    mutationFn: () =>
      api.page(page.module, page.name)("delete", { id, ...(version !== undefined && { version }) }),
    onSuccess: ({ status }) => {
      // After a lost reply, the row is already gone.
      if (status !== "deleted" && status !== "missing") return;
      deleted.current = true;
      toasts.add({ title: t("records.delete.done") });
      onDeleted();
    },
    onSettled: () => client.invalidateQueries({ queryKey: pagesKey(page) }),
  });

  function problem() {
    if (remove.error) return describeError(t, remove.error);
    switch (remove.data?.status) {
      case "conflict":
        return t("records.conflictEdit");
      case "refused":
        return remove.data.message;
      case "referenced": {
        const { by } = remove.data;
        return by === undefined
          ? t("records.delete.referencedElsewhere")
          : t("records.delete.referenced", { collection: readLabel(by) });
      }
      default:
        return undefined;
    }
  }

  return (
    <ConfirmDialog
      danger
      title={t("records.delete.title", { record: title })}
      description={
        <>
          {page.confirmDelete && `${readLabel(page.confirmDelete)} `}
          {t("records.delete.help")}
        </>
      }
      action={t("records.delete.confirm")}
      pending={remove.isPending}
      problem={problem()}
      onCancel={onCancel}
      onConfirm={() => remove.mutate()}
      // The button that opened this goes with the row.
      finalFocus={() => !deleted.current || document.getElementById("content")}
    />
  );
}
