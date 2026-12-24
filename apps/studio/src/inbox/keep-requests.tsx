import { StaffError, type FormSummary, type RetentionDays } from "@pakshi/staff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError, retentionQuery } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { displayName } from "../format.ts";
import { useSession } from "../session.ts";
import { Consequences } from "./consequences.tsx";
import { periods, shortens } from "./retention.ts";

export function KeepRequests({
  forms,
  selected,
}: {
  forms: readonly FormSummary[];
  selected: string | undefined;
}) {
  const { t } = useTranslation();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const initial = forms.find(({ id }) => id === selected) ?? forms[0];
  if (!initial || !can(session, "forms.inbox.delete")) return null;
  return (
    <>
      <IconButton label={t("inbox.keep.title")} onClick={() => setOpen(true)}>
        <CalendarClock aria-hidden />
      </IconButton>
      {open && <KeepDialog forms={forms} initial={initial.id} onClose={() => setOpen(false)} />}
    </>
  );
}

interface KeepDialogProps {
  forms: readonly FormSummary[];
  initial: string;
  onClose: () => void;
}

function KeepDialog({ forms, initial, onClose }: KeepDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [form, setForm] = useState(initial);
  const [choice, setChoice] = useState<{ days: RetentionDays; previous: RetentionDays }>();
  const [confirming, setConfirming] = useState(false);
  const retention = useQuery(retentionQuery(form));
  // The query can refetch while staff decide, and a colleague's change must then be a conflict.
  const current = choice ? choice.previous : retention.data?.days;
  const days = choice ? choice.days : current;
  const period = periods.find((item) => item.days === days);

  const save = useMutation({
    mutationFn: async ({ next, previous }: { next: RetentionDays; previous: RetentionDays }) => {
      const { saved } = await api.forms("setRetention", { form, days: next, previous });
      if (!saved) throw new StaffError(409);
    },
    onSuccess: (_result, { next }) => {
      client.setQueryData(retentionQuery(form).queryKey, { days: next });
      toasts.add({ title: t("inbox.keep.saved"), description: displayName(form) });
      onClose();
    },
    onError: async (error) => {
      const conflict = error instanceof StaffError && error.status === 409;
      if (conflict) {
        setConfirming(false);
        setChoice(undefined);
        await retention.refetch();
      }
      toasts.add({
        type: "error",
        title: t("inbox.keep.failed"),
        description: conflict ? t("inbox.keep.conflict") : describeError(t, error),
      });
    },
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (current === undefined || days === undefined) return;
    if (shortens(current, days)) setConfirming(true);
    else save.mutate({ next: days, previous: current });
  }

  if (confirming && period && period.days !== null && current !== undefined) {
    return (
      <Dialog
        open
        modal="alert"
        onClose={() => setConfirming(false)}
        title={t("inbox.keep.confirmTitle", { period: t(`inbox.keep.period.${period.name}`) })}
        description={t("inbox.keep.confirmHelp", { form: displayName(form) })}
      >
        <Consequences
          items={[t("inbox.keep.schedule"), t("inbox.keep.copies"), t("inbox.delete.messages")]}
        />
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            pending={save.isPending}
            onClick={() => save.mutate({ next: period.days, previous: current })}
          >
            {t("inbox.keep.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={onClose} title={t("inbox.keep.title")} description={t("inbox.keep.help")}>
      <form onSubmit={submit} className="mt-5 grid gap-5">
        {forms.length > 1 && (
          <Field label={t("inbox.form")}>
            {(control) => (
              <Select
                {...control}
                value={form}
                disabled={save.isPending}
                onChange={(event) => {
                  setForm(event.target.value);
                  setChoice(undefined);
                }}
              >
                {forms.map(({ id }) => (
                  <option key={id} value={id}>
                    {displayName(id)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {retention.isError && !retention.data ? (
          <LoadFailed error={retention.error} retry={() => retention.refetch()} />
        ) : (
          <Field
            label={t("inbox.keep.label")}
            help={
              period && t(period.days === null ? "inbox.keep.foreverHelp" : "inbox.keep.periodHelp")
            }
          >
            {(control) => (
              <Select
                {...control}
                value={period?.name ?? ""}
                disabled={!period || save.isPending}
                onChange={(event) => {
                  const chosen = periods.find(({ name }) => name === event.target.value);
                  if (chosen && current !== undefined)
                    setChoice({ days: chosen.days, previous: current });
                }}
              >
                {!period && <option value="">{t("common.loading")}</option>}
                {periods.map(({ name }) => (
                  <option key={name} value={name}>
                    {t(`inbox.keep.period.${name}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <DialogActions>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={days === current}
            pending={save.isPending}
          >
            {t("inbox.keep.save")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
