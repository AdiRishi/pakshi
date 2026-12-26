import { FormDialog, Notice, RadioField, TextLink, toast, useForm } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Payment } from "../data.ts";
import { useBuyerName, useMoney, useNames } from "../names.ts";
import { words } from "./words.ts";

interface TakeBackProps {
  payment: Payment;
  onClose: () => void;
}

/** Staff take a bill back, and say what happens to the booking that it is for. */
export function TakeBack({ payment, onClose }: TakeBackProps) {
  const text = useWords(words);
  const record = payment.for;
  const name = useBuyerName();
  const money = useMoney();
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
      {form.values.record === "cancel" && payment.besides.length > 0 && (
        <Notice tone="bad" title={text.besides}>
          <p>{text.besidesWhy}</p>
          {payment.besides.map(({ id, buyer, amount }) => (
            <p key={id}>
              <TextLink link={<Link to="/payments/$id" params={{ id }} />}>
                {text.besidesPaid(name(buyer), money(amount))}
              </TextLink>
            </p>
          ))}
        </Notice>
      )}
    </FormDialog>
  );
}
