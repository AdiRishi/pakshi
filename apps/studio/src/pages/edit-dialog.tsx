import type { CommitResult, StaffCollection } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { Button } from "../components/button.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { fieldLabel } from "../content/entries.ts";
import { newInputs } from "../content/inputs.ts";
import { useSession } from "../session.ts";
import { changesBetween, newValues, recordInputs, type Collections } from "./data.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { recordsKey } from "./queries.ts";
import { editableFields, RecordFields, useRecordForm } from "./record-form.tsx";
import type { ListedRecord } from "./use-listed.ts";

/** A repeated save can find a record that someone has changed since the first one added it. */
const isDone = (result: CommitResult) =>
  result.status === "saved" ||
  (result.status === "exists" && result.record.createdAt === result.record.updatedAt);

interface EditDialogProps {
  collection: StaffCollection;
  /** The record as staff opened it, or nothing to add one. */
  opened?: Omit<ListedRecord, "created">;
  collections: Collections;
  onClose: () => void;
}

export function EditDialog({ collection, collections, opened, onClose }: EditDialogProps) {
  const record = opened?.record;
  const { t } = useTranslation();
  const session = useSession();
  const client = useQueryClient();
  const fields = editableFields(collection.fields);
  const [initial] = useState(() =>
    record ? recordInputs({ ...collection, fields }, record) : newInputs(fields),
  );
  const form = useRecordForm(initial);
  const [deleting, setDeleting] = useState(false);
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
      if (isDone(result)) {
        toasts.add({ title: t("records.saved") });
        onClose();
      }
      if (result.status === "invalid") form.reject(result.errors);
      if (result.status === "duplicate")
        form.reject(Object.fromEntries(result.fields.map((field) => [field, "unique"])));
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
      case "exists":
        return isDone(save.data) ? undefined : t("records.addedAndChanged");
      case "duplicate":
        return save.data.fields.some((field) => Object.hasOwn(fields, field))
          ? undefined
          : t("records.duplicate");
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
      after={
        opened &&
        can(session, "data.delete") && (
          <div className="border-line mt-6 border-t pt-5">
            <Button icon={<Trash2 aria-hidden />} onClick={() => setDeleting(true)}>
              {t("records.delete.action")}
            </Button>
            {deleting && (
              <DeleteDialog
                collection={collection}
                collections={collections}
                opened={opened}
                onCancel={() => setDeleting(false)}
                onDeleted={onClose}
              />
            )}
          </div>
        )
      }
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
