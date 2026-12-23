import { StaffError, type WorkflowDetail, type WorkflowSignal } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Select } from "../components/select.tsx";
import { toasts } from "../components/toasts.tsx";
import { runQuery, workflowsKey } from "./data.ts";
import { DetailsEditor } from "./details-editor.tsx";
import { detailsFor, fieldLabel, readDetails } from "./details.ts";

interface DecisionDialogProps {
  run: WorkflowDetail;
  onClose: () => void;
}

const eventType = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,99}$/;

export function DecisionDialog({ run, onClose }: DecisionDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { id, signals } = run;
  const isSent = (type: string) => signals.some((signal) => signal.type === type);
  // A refresh behind the dialog must not swap the form someone is filling in.
  const [options] = useState(() => run.knownSignals.filter(({ type }) => !isSent(type)));
  const [chosen, setChosen] = useState(options[0]?.type);
  const [typed, setTyped] = useState("");
  const [details, setDetails] = useState(() => detailsFor(options[0]?.fields));
  const [checked, setChecked] = useState(false);
  const type = chosen ?? typed.trim();

  const send = useMutation({
    mutationFn: async (signal: WorkflowSignal) => {
      await api.workflows.signal(id, signal);
      // A run that ended first answers normally but saves no decision.
      const latest = await client.query({ ...runQuery(id), staleTime: 0 });
      return latest.signals.some((saved) => saved.type === signal.type);
    },
    onSuccess: (saved) => {
      toasts.add(
        saved
          ? { title: t("activity.workflows.decided") }
          : {
              type: "error",
              title: t("activity.workflows.decideEnded"),
              description: t("activity.workflows.decideEndedHelp"),
            },
      );
      onClose();
    },
    onSettled: () => client.invalidateQueries({ queryKey: workflowsKey }),
  });

  function problem() {
    const { error } = send;
    if (!error) return undefined;
    if (error instanceof StaffError && error.status === 409)
      return t("activity.workflows.decideConflict");
    return `${describeError(t, error)} ${t("activity.workflows.decideRepeat")}`;
  }

  function nameProblem() {
    if (!checked || chosen !== undefined) return undefined;
    if (!eventType.test(type)) return t("activity.workflows.decisionNameInvalid");
    return isSent(type) && !send.isError ? t("activity.workflows.decisionUsed") : undefined;
  }

  return (
    <FormDialog
      title={t("activity.workflows.decideTitle", { run: run.key })}
      description={t("activity.workflows.decideHelp")}
      action={t("activity.workflows.decideAction")}
      pending={send.isPending}
      problem={problem()}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        const payload = readDetails(details);
        if (eventType.test(type) && payload.status === "ready")
          send.mutate({ type, payload: payload.value });
      }}
    >
      {options.length > 0 && (
        <Field label={t("activity.workflows.decision")}>
          {(control) => (
            <Select
              {...control}
              value={chosen ?? ""}
              onChange={({ target }) => {
                const next = options.find((option) => option.type === target.value);
                setChosen(next?.type);
                setChecked(false);
                setDetails(detailsFor(next?.fields));
              }}
            >
              {options.map((option) => (
                <option key={option.type} value={option.type}>
                  {fieldLabel(option.type)}
                </option>
              ))}
              <option value="">{t("activity.workflows.otherDecision")}</option>
            </Select>
          )}
        </Field>
      )}
      {chosen === undefined && (
        <TextField
          label={t("activity.workflows.decisionName")}
          help={t("activity.workflows.decisionNameHelp")}
          value={typed}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          error={nameProblem()}
          onChange={({ target }) => setTyped(target.value)}
        />
      )}
      <DetailsEditor details={details} checked={checked} onChange={setDetails} />
    </FormDialog>
  );
}
