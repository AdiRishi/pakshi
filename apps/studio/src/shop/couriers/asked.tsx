import { NextStep, useFormat } from "@repo/ui";
import type { ReactNode } from "react";

import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { type StepProps, useGoOn } from "../orders/use-send.ts";
import type { Booking } from "./data.ts";
import { words } from "./words.ts";

const anHour = 60 * 60_000;

interface AskedProps extends StepProps {
  booking: Booking;
  otherWay: ReactNode;
}

/** The answer of the courier got lost, or it takes its time. Another booking could be a second one. */
export function Asked({ booking: { courier, at, state }, otherWay, ...props }: AskedProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const goOn = useGoOn(props);
  const isLong = useNow() - at > anHour;
  if (state === "cancelling")
    return (
      <NextStep
        title={text.cancelling(courier)}
        action={{ label: text.goOn, onAction: () => goOn() }}
      >
        {text.cancelWait}
      </NextStep>
    );
  return (
    <NextStep title={text.asked(courier)} action={{ label: text.goOn, onAction: () => goOn() }}>
      <p>{isLong ? text.askedLong(courier, momentInside(at)) : text.askedWhy}</p>
      {isLong && <div className="-ms-3 mt-1">{otherWay}</div>}
    </NextStep>
  );
}
