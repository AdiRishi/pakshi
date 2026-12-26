import { FormDialog, RadioField, toast, useForm } from "@repo/ui";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Payment } from "../data.ts";
import { useNames } from "../names.ts";
import { words } from "./words.ts";

interface TakeBackProps {
  payment: Payment;
  onClose: () => void;
}

/** Staff take a bill back, and say what happens to the booking that it is for. */
export function TakeBack({ payment, onClose }: TakeBackProps) {
  const text = useWords(words);
  const record = payment.for;
  const { titleOf } = useNames(record ? [record] : [], null);
  const form = useForm<{ record: "keep" | "cancel" | null }>({
    saved: { record: null },
    required: record ? ["record"] : [],
    save: async (values) => {
      const cancels = values.record === "cancel";
      await api.call("money.take_bill_back", { payment: payment.id, cancels });
      toast.success(text.takeBackDone);
      onClose();
    },
  });
  const consequence =
    payment.order !== null
      ? text.takeBackOrder
      : payment.subscription !== null
        ? text.takeBackMembership
        : text.takeBackWhy;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.takeBackTitle}
      submit={text.takeBack}
      needsPerson={{ kind: "stop", consequence }}
    >
      {record && (
        <RadioField
          label={text.takeBackRecord(titleOf(record))}
          choices={[
            { value: "keep", label: text.recordStays },
            { value: "cancel", label: text.recordGoes },
          ]}
          {...form.field("record")}
        />
      )}
    </FormDialog>
  );
}
