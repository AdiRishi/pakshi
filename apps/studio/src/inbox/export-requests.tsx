import type { FormSummary, InboxQuery } from "@pakshi/staff";
import { Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { buttonClass, Button, IconButton } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { displayName } from "../format.ts";

interface ExportProps {
  forms: readonly FormSummary[];
  filters: Omit<InboxQuery, "cursor">;
}

export function ExportRequests({ forms, filters }: ExportProps) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const exportable = forms.filter(({ operations }) => operations?.includes("export"));
  const form = filters.form ?? (forms.length === 1 ? forms[0]?.id : undefined);
  const label = t("inbox.export.title");

  if (form !== undefined) {
    if (!exportable.some(({ id }) => id === form)) return null;
    return (
      <a
        href={api.exportUrl({ ...filters, form })}
        download
        aria-label={label}
        title={label}
        className={buttonClass({ variant: "quiet", iconOnly: true })}
      >
        <Download aria-hidden />
      </a>
    );
  }
  const [first] = exportable;
  if (!first) return null;
  return (
    <>
      <IconButton label={label} onClick={() => setChoosing(true)}>
        <Download aria-hidden />
      </IconButton>
      {choosing && (
        <ExportDialog
          filters={filters}
          forms={exportable}
          initial={first.id}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  );
}

interface ExportDialogProps extends ExportProps {
  initial: string;
  onClose: () => void;
}

function ExportDialog({ forms, filters, initial, onClose }: ExportDialogProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState(initial);
  const { q, status = "active" } = filters;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("inbox.export.title")}
      description={t("inbox.export.help")}
    >
      <div className="mt-5">
        <Field label={t("inbox.form")}>
          {(control) => (
            <Select {...control} value={form} onChange={(event) => setForm(event.target.value)}>
              {forms.map(({ id }) => (
                <option key={id} value={id}>
                  {displayName(id)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <p className="mt-4 text-pretty wrap-anywhere">
        {t(`inbox.export.scope.${status}`)} {q && t("inbox.export.search", { q })}
      </p>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <a
          href={api.exportUrl({ ...filters, form })}
          download
          onClick={onClose}
          className={buttonClass({ variant: "primary" })}
        >
          <Download aria-hidden />
          {t("inbox.download")}
        </a>
      </DialogActions>
    </Dialog>
  );
}
