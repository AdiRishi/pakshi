import { CheckField, FormDialog, useForm } from "@repo/ui";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import type { Order } from "../data.ts";
import { Tracking } from "./tracking.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface CorrectTrackingProps {
  order: Order;
  parcel: Order["parcels"][number];
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

export function CorrectTracking({ order, parcel, ...overlay }: CorrectTrackingProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const [once, setOnce] = useState(() => crypto.randomUUID());
  const { id, buyer } = order;
  const { tracking, trackingUrl } = parcel;
  const form = useForm({
    saved: { tracking: tracking ?? trackingUrl ?? "", tellBuyer: true },
    save: (values) =>
      atFields(() =>
        call("orders.correct_tracking", {
          id,
          parcel: parcel.id,
          once,
          tracking: values.tracking.trim() || null,
          tellBuyer: values.tellBuyer,
        }),
      ),
  });
  return (
    <FormDialog
      isOpen={overlay.isOpen}
      onOpenChange={(open) => {
        if (!open) setOnce(crypto.randomUUID());
        overlay.onOpenChange(open);
      }}
      form={form}
      title={text.correctTitle}
      submit={text.save}
      done={text.saved}
    >
      <Tracking {...form.field("tracking")} />
      <CheckField
        label={text.tellAgain(buyer.name)}
        hint={text.tellAgainHint}
        {...form.field("tellBuyer")}
      />
    </FormDialog>
  );
}
