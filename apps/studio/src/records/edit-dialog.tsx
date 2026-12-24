import type { StaffCollection, StoredRecord } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { newInputs } from "../content/inputs.ts";
import { changesBetween, newValues, recordInputs } from "./data.ts";
import { recordsKey } from "./queries.ts";
import { editableFields, RecordFields, useRecordForm } from "./record-form.tsx";

interface EditDialogProps {
  collection: StaffCollection;
  /** The record as staff opened it, or nothing to add one. */
  record?: StoredRecord;
  onClose: () => void;
}

export function EditDialog({ collection, record, onClose }: EditDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const fields = editableFields(collection.fields);
  const [initial] = useState(() =>
    record ? recordInputs({ ...collection, fields }, record) : newInputs(fields),
  );
  const form = useRecordForm(initial);
  const { name } = collection;

  const save = useMutation({
    mutationFn: () =>
      record
        ? api.data("update", {
            collection: name,
            id: record.id,
            version: record.version,
            changes: changesBetween(initial, form.inputs),
          })
        : // Pressing Save again after a lost reply finds the record that was added.
          once("record-create", { collection: name, values: newValues(form.inputs) }, (add, key) =>
            api.data("create", { ...add, key }),
          ),
    onSuccess: (result) => {
      switch (result.status) {
        case "saved":
        case "exists":
          toasts.add({ title: t("records.saved") });
          onClose();
          break;
        case "invalid":
          form.reject(result.errors);
          break;
        case "duplicate":
          form.reject(Object.fromEntries(result.fields.map((field) => [field, "unique"])));
          break;
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: recordsKey(name) }),
  });

  function problem() {
    if (save.error) return describeError(t, save.error);
    switch (save.data?.status) {
      case "conflict":
        return t("records.conflictEdit");
      case "missing":
        return t("records.missing");
      default:
        return undefined;
    }
  }

  return (
    <FormDialog
      title={record ? t("records.edit") : t("records.add")}
      action={t("records.save")}
      pending={save.isPending}
      problem={problem()}
      onClose={onClose}
      onSubmit={() => {
        if (form.check()) save.mutate();
      }}
    >
      <RecordFields form={form} />
    </FormDialog>
  );
}
