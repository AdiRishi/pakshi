import { toast, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { HandCoins } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { refreshShopAndMoney, type Payment } from "../data.ts";
import { Mistake } from "./mistake.tsx";
import { RecordMoney } from "./record.tsx";
import { words } from "./words.ts";

interface ByHand {
  /** Says that an open bill is paid. */
  readonly record: readonly Action[];
  /** Says that it never was, or takes their bill back. */
  readonly more: readonly Action[];
  readonly dialog: ReactNode;
}

/** What staff can do by hand with a payment. `onClose` hears of every dialog that closes. */
export function useByHand(payment: Payment, onClose: () => void): ByHand {
  const text = useWords(words);
  const client = useQueryClient();
  const [open, setOpen] = useState<"record" | "mistake">();
  const canRecord = useCan()("payments.record");
  const isOpen = payment.link !== null;
  const close = () => {
    setOpen(undefined);
    onClose();
    refreshShopAndMoney(client).catch(reportError);
  };
  const takeBack: Action = {
    label: text.takeBack,
    onAction: async () => {
      await api.call("money.take_bill_back", { payment: payment.id });
      toast.success(text.takeBackDone);
      await refreshShopAndMoney(client);
    },
    asks: {
      kind: "stop",
      question: text.takeBackTitle,
      consequence: text.takeBackWhy,
      confirm: text.takeBack,
    },
  };
  const isWrittenDown = payment.byHand !== null && payment.standing !== "mistaken";
  return {
    record:
      canRecord && isOpen
        ? [
            {
              label: text.record,
              icon: <HandCoins aria-hidden />,
              onAction: () => setOpen("record"),
            },
          ]
        : [],
    more: canRecord
      ? [
          ...(isOpen && payment.isOwnBill ? [takeBack] : []),
          ...(isWrittenDown ? [{ label: text.mistake, onAction: () => setOpen("mistake") }] : []),
        ]
      : [],
    dialog:
      open === "record" ? (
        <RecordMoney payment={payment} onClose={close} />
      ) : open === "mistake" ? (
        <Mistake payment={payment} onClose={close} />
      ) : null,
  };
}
