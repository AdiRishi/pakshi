import { askAndRun, toast } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Payment } from "../data.ts";
import { Mistake } from "./mistake.tsx";
import { RecordMoney } from "./record.tsx";
import { words } from "./words.ts";

/** What staff can do by hand here: say that it is paid, that it never was, or take their bill back. */
export function ByHand({ payment }: { payment: Payment }) {
  const text = useWords(words);
  const client = useQueryClient();
  const [open, setOpen] = useState<"record" | "mistake" | null>(null);
  const close = () => setOpen(null);
  if (!useCan()("payments.record")) return null;
  const isOpen = payment.link !== null;
  const question = {
    kind: "stop",
    question: text.takeBackTitle,
    consequence: text.takeBackWhy,
    confirm: text.takeBack,
  } as const;
  const takeBack = async () => {
    await api.call("money.take_bill_back", { payment: payment.id });
    await client.invalidateQueries();
    toast.success(text.takeBackDone);
  };
  return (
    <>
      {isOpen && (
        <>
          <Button onClick={() => setOpen("record")}>{text.record}</Button>
          <p className="text-muted-foreground text-sm text-pretty">{text.recordHelp}</p>
        </>
      )}
      {isOpen && payment.isOwnBill && (
        <Button
          onClick={() => {
            askAndRun(question, takeBack).catch(reportError);
          }}
        >
          {text.takeBack}
        </Button>
      )}
      {payment.byHand && payment.standing !== "mistaken" && (
        <Button onClick={() => setOpen("mistake")}>{text.mistake}</Button>
      )}
      {open === "record" && <RecordMoney payment={payment} onClose={close} />}
      {open === "mistake" && <Mistake payment={payment} onClose={close} />}
    </>
  );
}
