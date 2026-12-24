import type { StaffCollection, StoredRecord } from "@pakshi/staff";

import { FormDialog } from "../components/form-dialog.tsx";
import { blankInputs, encode } from "../content/inputs.ts";
import { RecordFields, useRecordForm } from "./record-form.tsx";
import type { useRecordAction } from "./use-record-action.ts";

interface ActionDialogProps {
  action: StaffCollection["actions"][number];
  record: StoredRecord;
  title: string;
  run: ReturnType<typeof useRecordAction>;
  onClose: () => void;
}

/** Asks for what an action needs before it runs. */
export function ActionDialog({ action, record, title, run, onClose }: ActionDialogProps) {
  const form = useRecordForm(blankInputs(action.input));
  return (
    <FormDialog
      title={action.label}
      description={title}
      action={action.label}
      pending={run.isPending}
      problem={run.problem}
      onClose={onClose}
      onSubmit={() => {
        if (!form.check()) return;
        run.mutate(
          { record, action: action.name, input: encode(form.inputs) },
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
