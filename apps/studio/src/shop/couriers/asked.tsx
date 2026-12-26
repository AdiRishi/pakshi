import { Button, NextStep, useFormat } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { api } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { type StepProps, useGoOn } from "../orders/use-send.ts";
import type { Booking } from "./data.ts";
import { words } from "./words.ts";

const anHour = 60 * 60_000;

interface AskedProps extends StepProps {
  booking: Booking;
  otherWay: ReactNode;
}

/** The answer of the courier got lost, or it takes its time. Another booking could be a second one. */
export function Asked({ booking: { id, courier, at, state }, otherWay, ...props }: AskedProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { momentInside } = useFormat();
  const goOn = useGoOn(props);
  const isLong = useNow() - at > anHour;
  if (state === "cancelling")
    return (
      <NextStep
        title={text.cancelling(courier)}
        action={{ label: text.goOn, onAction: () => goOn() }}
      >
        <p>{text.cancelWait}</p>
        <Button
          label={text.discard}
          variant="quiet"
          asks={{
            kind: "stop",
            question: text.discardQuestion,
            consequence: text.discardRisk(courier),
            confirm: text.destroyed,
          }}
          onAction={async () => {
            try {
              await api.call("couriers.discard", { id });
            } finally {
              await refreshShopAndMoney(client);
            }
          }}
        />
      </NextStep>
    );
  return (
    <NextStep title={text.asked(courier)} action={{ label: text.goOn, onAction: () => goOn() }}>
      <p>{isLong ? text.askedLong(courier, momentInside(at)) : text.askedWhy}</p>
      {isLong && <div className="-ms-3 mt-1">{otherWay}</div>}
    </NextStep>
  );
}
