import type { StaffCollection, StoredRecord } from "@pakshi/staff";

import { FormDialog } from "../components/form-dialog.tsx";
import { newInputs } from "../content/inputs.ts";
import { readLabel } from "../i18n/index.ts";
import { newValues } from "./data.ts";
import { RecordFields, useRecordForm } from "./record-form.tsx";
import { useRecordAction } from "./use-record-action.ts";

interface ActionDialogProps {
  collection: StaffCollection;
  action: StaffCollection["actions"][number];
  /** Nothing when the action does not start from a record. */
  record?: StoredRecord;
  title?: string;
  onClose: () => void;
}

/** Asks for what an action needs before it runs. */
export function ActionDialog({ collection, action, record, title, onClose }: ActionDialogProps) {
  const run = useRecordAction(collection, true);
  const form = useRecordForm(newInputs(action.input));
  return (
    <FormDialog
      title={readLabel(action.label)}
      description={title}
      action={readLabel(action.label)}
      pending={run.isPending}
      problem={run.problem}
      onClose={onClose}
      onSubmit={() => {
        if (!form.check()) return;
        run.mutate(
          { record, action: action.name, input: newValues(form.inputs) },
          {
            onSuccess: (result) => {
              if (result.status === "invalid") form.reject(result.errors);
              if (result.status === "done") onClose();
            },
          },
        );
      }}
    >
      <RecordFields form={form} />
    </FormDialog>
  );
}
