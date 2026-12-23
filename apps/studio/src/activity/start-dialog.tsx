import { StaffError, type WorkflowList, type WorkflowStart } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Select } from "../components/select.tsx";
import { workflowsKey } from "./data.ts";
import { DetailsEditor } from "./details-editor.tsx";
import { detailsFor, fieldLabel, readDetails } from "./details.ts";

interface StartDialogProps {
  workflows: WorkflowList["workflows"];
  onClose: () => void;
}

export function StartDialog({ workflows, onClose }: StartDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(workflows[0]?.name ?? "");
  const [reference, setReference] = useState("");
  const [details, setDetails] = useState(() => detailsFor(workflows[0]?.fields));
  const [checked, setChecked] = useState(false);
  const key = reference.trim();
  // The reference identifies the run, so sending the same start again finds it.
  const start = useMutation({
    mutationFn: (input: WorkflowStart) => api.workflows.start(input),
    onSuccess: async ({ id }) => {
      onClose();
      await navigate({ to: "/activity/workflows/$run", params: { run: id } });
    },
    onSettled: () => client.invalidateQueries({ queryKey: workflowsKey }),
  });

  function problem() {
    const { error } = start;
    if (!error) return undefined;
    if (error instanceof StaffError && error.status === 409)
      return t("activity.workflows.startConflict");
    if (error instanceof StaffError && error.status === 404)
      return t("activity.workflows.startMissing");
    return `${describeError(t, error)} ${t("activity.workflows.startRepeat")}`;
  }

  return (
    <FormDialog
      title={t("activity.workflows.start")}
      action={t("activity.workflows.startAction")}
      pending={start.isPending}
      problem={problem()}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        const input = readDetails(details);
        if (key && input.status === "ready") start.mutate({ name, key, input: input.value });
      }}
    >
      <Field label={t("activity.workflows.workflow")}>
        {(control) => (
          <Select
            {...control}
            value={name}
            onChange={({ target }) => {
              setName(target.value);
              setChecked(false);
              setDetails(detailsFor(workflows.find((one) => one.name === target.value)?.fields));
            }}
          >
            {workflows.map((workflow) => (
              <option key={workflow.name} value={workflow.name}>
                {fieldLabel(workflow.name)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <TextField
        label={t("activity.workflows.reference")}
        help={t("activity.workflows.referenceHelp")}
        value={reference}
        maxLength={512}
        autoComplete="off"
        error={checked && !key ? t("activity.workflows.referenceRequired") : undefined}
        onChange={({ target }) => setReference(target.value)}
      />
      <DetailsEditor details={details} checked={checked} onChange={setDetails} />
    </FormDialog>
  );
}
