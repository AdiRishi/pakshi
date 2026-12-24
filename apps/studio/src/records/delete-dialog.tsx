import type { StaffCollection } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Alert } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { fieldLabel } from "../content/entries.ts";
import { findCollection, type Collections } from "./data.ts";
import { recordsKey } from "./queries.ts";
import type { ListedRecord } from "./use-listed.ts";

interface DeleteDialogProps {
  collection: StaffCollection;
  collections: Collections;
  /** The record as staff opened it. */
  opened: Pick<ListedRecord, "record" | "title">;
  onClose: () => void;
}

export function DeleteDialog({
  collection: { name },
  collections,
  opened: { record, title },
  onClose,
}: DeleteDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const deleted = useRef(false);
  const remove = useMutation({
    mutationFn: () =>
      api.data("delete", { collection: name, id: record.id, version: record.version }),
    onSuccess: ({ status }) => {
      // After a lost reply, the record is already gone.
      if (status !== "saved" && status !== "missing") return;
      deleted.current = true;
      toasts.add({ title: t("records.delete.done") });
      onClose();
    },
    onSettled: () => client.invalidateQueries({ queryKey: recordsKey(name) }),
  });

  function problem() {
    if (remove.error) return describeError(t, remove.error);
    switch (remove.data?.status) {
      case "conflict":
        return t("records.conflictEdit");
      case "referenced": {
        const { by } = remove.data;
        return t("records.delete.referenced", {
          collection: fieldLabel(by, findCollection(collections, by)),
        });
      }
      default:
        return undefined;
    }
  }
  const refused = problem();

  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t("records.delete.title", { record: title })}
      description={t("records.delete.help")}
      // The button that opened this goes with the record.
      finalFocus={() => !deleted.current || document.getElementById("content")}
    >
      {refused && (
        <div className="mt-5">
          <Alert>{refused}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="danger" pending={remove.isPending} onClick={() => remove.mutate()}>
          {t("records.delete.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
