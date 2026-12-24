import type { PageAction, Row } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { newInputs } from "../content/inputs.ts";
import { readLabel } from "../i18n/index.ts";
import { newValues } from "./data.ts";
import { PageFields, usePageForm } from "./page-form.tsx";
import { usePageAction } from "./use-page-action.ts";

interface ActionDialogProps {
  action: PageAction;
  /** Nothing when the action does not start from a row. */
  row?: Row;
  title?: string;
  onClose: () => void;
}

/** Whether staff have something to fill in or to read before the action runs. */
export const asksFirst = ({ input, confirm }: PageAction) =>
  confirm !== undefined || Object.keys(input).length > 0;

export function ActionDialog(props: ActionDialogProps) {
  return Object.keys(props.action.input).length ? (
    <ActionForm {...props} />
  ) : (
    <ActionQuestion {...props} />
  );
}

function ActionForm({ action, row, title, onClose }: ActionDialogProps) {
  const run = usePageAction(true);
  const form = usePageForm(newInputs(action.input));
  const label = readLabel(action.label);
  const confirm = action.confirm && readLabel(action.confirm);
  return (
    <FormDialog
      title={label}
      description={[title, confirm].filter(Boolean).join(". ")}
      action={label}
      pending={run.isPending}
      problem={run.problem}
      onClose={onClose}
      onSubmit={() => {
        if (!form.check()) return;
        run.mutate(
          { row, action: action.name, input: newValues(form.inputs) },
          {
            onSuccess: (result) => {
              if (result.status === "invalid") form.reject(result.errors);
              if (result.status === "done") onClose();
            },
          },
        );
      }}
    >
      <PageFields form={form} />
    </FormDialog>
  );
}

function ActionQuestion({ action, row, title, onClose }: ActionDialogProps) {
  const { t } = useTranslation();
  const run = usePageAction(true);
  const label = readLabel(action.label);
  return (
    <ConfirmDialog
      title={
        title === undefined
          ? t("records.confirmAction", { action: label })
          : t("records.confirmActionFor", { action: label, record: title })
      }
      description={action.confirm && readLabel(action.confirm)}
      action={label}
      pending={run.isPending}
      problem={run.problem}
      onCancel={onClose}
      onConfirm={() =>
        run.mutate(
          { row, action: action.name, input: {} },
          { onSuccess: ({ status }) => status === "done" && onClose() },
        )
      }
    />
  );
}
