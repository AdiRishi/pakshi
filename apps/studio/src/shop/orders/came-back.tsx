import { FormDialog, toast, useForm } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { type Chosen, chosenOf, Counts } from "./counts.tsx";
import type { Parcel } from "./parcel-list.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface CameBackProps {
  order: Order;
  parcel: Parcel;
  onClose: () => void;
}

/** A parcel is in the shop again, and somebody has looked at what is in it. */
export function CameBack({ order, parcel, onClose }: CameBackProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const inIt = new Map(parcel.things.map((thing) => [thing.line, thing]));
  const lines = order.lines.filter(({ id }) => inIt.has(id));
  const form = useForm<{ counts: Chosen }>({
    saved: {
      counts:
        parcel.state === "back" && !parcel.isUnseen
          ? Object.fromEntries(parcel.things.map(({ line, unfit }) => [line, unfit]))
          : {},
    },
    save: async ({ counts }) => {
      const unfit = chosenOf(lines, counts);
      await call("orders.report", { id: order.id, parcel: parcel.number, state: "back", unfit });
      toast.success(text.parcelIsBack(parcel.number));
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.parcelIsBack(parcel.number)}
      description={text.unfitHelp}
      submit={text.save}
    >
      <Counts
        lines={lines}
        mostOf={({ id }) => inIt.get(id)?.quantity ?? 0}
        counts={form.values.counts}
        onChange={(counts) => form.change("counts", counts)}
        error={undefined}
      />
    </FormDialog>
  );
}
