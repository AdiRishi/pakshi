import type { SaveResult } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { fieldLabel } from "../content/entries.ts";
import { newInputs } from "../content/inputs.ts";
import { changesBetween, newValues, rowInputs, usePage } from "./data.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { editableFields, PageFields, usePageForm } from "./page-form.tsx";
import { pagesKey } from "./queries.ts";
import type { ListedRow } from "./use-listed.ts";

/** A repeated save can find a row that someone has changed since the first one added it. */
const isDone = (result: SaveResult) =>
  result.status === "saved" || (result.status === "exists" && !result.changed);

interface EditDialogProps {
  /** The row as staff opened it, or nothing to add one. */
  opened?: Omit<ListedRow, "created">;
  onClose: () => void;
}

export function EditDialog({ opened, onClose }: EditDialogProps) {
  const page = usePage();
  const row = opened?.row;
  const { t } = useTranslation();
  const client = useQueryClient();
  const fields = editableFields(page.fields);
  const [initial] = useState(() => (row ? rowInputs({ fields }, row) : newInputs(fields)));
  const form = usePageForm(initial);
  const call = api.page(page.module, page.name);

  const save = useMutation({
    mutationFn: () =>
      row
        ? call("update", {
            id: row.id,
            ...(row.version !== undefined && { version: row.version }),
            changes: changesBetween(initial, form.inputs),
          })
        : // Pressing Save again after a lost reply finds the row that was added.
          once(
            `${page.module}/${page.name}.create`,
            { values: newValues(form.inputs) },
            (add, key) => call("create", { ...add, key }),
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
    onSettled: () => client.invalidateQueries({ queryKey: pagesKey(page) }),
  });

  function problem() {
    if (save.error) return describeError(t, save.error);
    switch (save.data?.status) {
      case "conflict":
        return t("records.conflictEdit");
      case "missing":
        return t("records.missing");
      case "refused":
        return save.data.message;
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
      title={row ? t("records.edit") : t("records.add")}
      action={t("records.save")}
      pending={save.isPending}
      problem={problem()}
      onClose={onClose}
      onSubmit={() => {
        if (form.check()) save.mutate();
      }}
      after={opened && <DeleteSection opened={opened} onDeleted={onClose} />}
    >
      <PageFields form={form} />
      {opened && (
        <Texts names={(name) => page.fields[name]?.readOnly === true} texts={opened.texts} />
      )}
    </FormDialog>
  );
}

/** Shows a row in full where staff can't change it. */
export function DetailDialog({
  opened,
  onClose,
}: {
  opened: Omit<ListedRow, "created">;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} title={opened.title}>
      <div className="mt-5">
        <Texts names={() => true} texts={opened.texts} />
      </div>
      <DialogActions>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogActions>
      <DeleteSection opened={opened} onDeleted={onClose} />
    </Dialog>
  );
}

function DeleteSection({
  opened,
  onDeleted,
}: {
  opened: Pick<ListedRow, "row" | "title">;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const page = usePage();
  const [deleting, setDeleting] = useState(false);
  if (!page.can.delete) return null;
  return (
    <div className="border-line mt-6 border-t pt-5">
      <Button icon={<Trash2 aria-hidden />} onClick={() => setDeleting(true)}>
        {t("records.delete.action")}
      </Button>
      {deleting && (
        <DeleteDialog opened={opened} onCancel={() => setDeleting(false)} onDeleted={onDeleted} />
      )}
    </div>
  );
}

interface TextsProps extends Pick<ListedRow, "texts"> {
  names: (name: string) => boolean;
}

/** The list can cut a long value short, so this shows what staff can read but not change. */
function Texts({ names, texts }: TextsProps) {
  const { fields } = usePage();
  const shown = Array.from(texts).filter(([name]) => names(name));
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
