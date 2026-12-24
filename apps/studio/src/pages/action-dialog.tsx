import type { PageAction, Row } from "@pakshi/staff";
import { useEffect, useRef, type RefObject } from "react";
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
  heading?: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/** An action can take its button out of the list, or the whole row, and so can someone else. */
function useClosing({ heading, onClose }: ActionDialogProps) {
  const done = useRef(false);
  // The row can go in the same moment as the dialog, so look for it once both have been drawn.
  useEffect(
    () => () => {
      if (done.current && heading) (heading.current ?? document.getElementById("content"))?.focus();
    },
    [heading],
  );
  return {
    finish: () => {
      done.current = true;
      onClose();
    },
    finalFocus: () => {
      if (!heading) return true;
      if (done.current) return false;
      return heading.current ? true : document.getElementById("content");
    },
  };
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

function ActionForm(props: ActionDialogProps) {
  const { action, row, title, onClose } = props;
  const { t } = useTranslation();
  const run = usePageAction(true);
  const closing = useClosing(props);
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
      dismiss={t("common.goBack")}
      finalFocus={closing.finalFocus}
      onClose={onClose}
      onSubmit={() => {
        if (!form.check()) return;
        run.mutate(
          { row, action: action.name, input: newValues(form.inputs) },
          {
            onSuccess: (result) => {
              if (result.status === "invalid") form.reject(result.errors);
              if (result.status === "done") closing.finish();
            },
          },
        );
      }}
    >
      <PageFields form={form} />
    </FormDialog>
  );
}

function ActionQuestion(props: ActionDialogProps) {
  const { action, row, title, onClose } = props;
  const { t } = useTranslation();
  const run = usePageAction(true);
  const closing = useClosing(props);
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
      dismiss={t("common.goBack")}
      finalFocus={closing.finalFocus}
      onCancel={onClose}
      onConfirm={() =>
        run.mutate(
          { row, action: action.name, input: {} },
          { onSuccess: ({ status }) => status === "done" && closing.finish() },
        )
      }
    />
  );
}
