import type { StaffCollection } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { fieldLabel } from "../content/entries.ts";
import { newInputs } from "../content/inputs.ts";
import { changesBetween, newValues, recordInputs } from "./data.ts";
import { recordsKey } from "./queries.ts";
import { editableFields, RecordFields, useRecordForm } from "./record-form.tsx";
import type { ListedRecord } from "./use-listed.ts";

interface EditDialogProps {
  collection: StaffCollection;
  /** The record as staff opened it, or nothing to add one. */
  opened?: Pick<ListedRecord, "record" | "texts">;
  onClose: () => void;
}

export function EditDialog({ collection, opened, onClose }: EditDialogProps) {
  const record = opened?.record;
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
      {opened && <ReadOnlyFields collection={collection} texts={opened.texts} />}
    </FormDialog>
  );
}

/** The list can cut a long value short, so this shows what staff can read but not change. */
function ReadOnlyFields({
  collection: { fields },
  texts,
}: Pick<EditDialogProps, "collection"> & Pick<ListedRecord, "texts">) {
  const shown = Array.from(texts).filter(([name]) => fields[name]?.readOnly);
  if (!shown.length) return null;
  return (
    <dl className="grid gap-5">
      {shown.map(([name, text]) => (
        <div key={name} className="grid gap-1.5">
          <dt className="font-medium">{fieldLabel(name, fields[name])}</dt>
          <dd className="wrap-anywhere whitespace-pre-line">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
