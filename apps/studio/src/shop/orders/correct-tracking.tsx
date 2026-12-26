import { CheckField, FormDialog, TextField, useForm } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface CorrectTrackingProps {
  order: Order;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

export function CorrectTracking({ order, ...overlay }: CorrectTrackingProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const { id, buyer, tracking, trackingUrl } = order;
  const form = useForm({
    saved: { tracking: tracking ?? trackingUrl ?? "", tellBuyer: true },
    save: (values) =>
      atFields(() =>
        call("orders.correct_tracking", {
          id,
          tracking: values.tracking.trim() || null,
          tellBuyer: values.tellBuyer,
        }),
      ),
  });
  return (
    <FormDialog
      {...overlay}
      form={form}
      title={text.correctTitle}
      submit={text.save}
      done={text.saved}
    >
      <TextField label={text.tracking} hint={text.trackingHint} {...form.field("tracking")} />
      <CheckField
        label={text.tellAgain(buyer.name)}
        hint={text.tellAgainHint}
        {...form.field("tellBuyer")}
      />
    </FormDialog>
  );
}
