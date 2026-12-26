import { FormDialog, LongTextField, RadioField, toast, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { api, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Payment } from "../data.ts";
import { useBuyerName } from "../words.ts";
import { words } from "./words.ts";

interface MistakeProps {
  payment: Payment;
  onClose: () => void;
}

/** Money that staff wrote down never came, and they say what is true now. */
export function Mistake({ payment, onClose }: MistakeProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const name = useBuyerName()(payment.buyer);
  const form = useForm<{
    outcome: Question<"money.was_a_mistake">["outcome"] | null;
    reason: string;
  }>({
    saved: { outcome: "owed", reason: "" },
    required: ["outcome", "reason"],
    save: async ({ outcome, reason }) => {
      if (!outcome) return;
      const asked = { payment: payment.id, reason, outcome };
      const { instead } = await api.call("money.was_a_mistake", asked);
      await client.invalidateQueries();
      toast.success(outcome === "owed" ? text.owedDone : text.cancelDone);
      onClose();
      if (instead !== null) await navigate({ to: "/payments/$id", params: { id: instead } });
    },
  });
  const hasEmail = payment.buyer.email !== null;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.mistakeTitle}
      submit={text.mistakeConfirm}
      needsPerson={{
        kind: "refund",
        consequence:
          form.values.outcome === "cancel"
            ? text.cancelWhy(name, hasEmail)
            : text.owedWhy(name, hasEmail),
      }}
    >
      <RadioField
        label={text.whatNow}
        choices={[
          { value: "owed", label: text.owed },
          { value: "cancel", label: text.cancel },
        ]}
        {...form.field("outcome")}
      />
      <LongTextField
        label={text.reason}
        hint={text.reasonHint}
        maxLength={300}
        rows={2}
        {...form.field("reason")}
      />
    </FormDialog>
  );
}
