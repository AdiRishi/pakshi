import { StaffRefusal } from "@repo/staff-client";
import { NextStep, Notice, type Refused, StepForm, toast, useForm, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useMoney } from "../../money/names.ts";
import { chosenOf, type Items } from "../orders/counts.tsx";
import { Pieces, piecesOf, usePackTitle } from "../orders/pieces.tsx";
import { nameOf } from "../orders/use-queue.ts";
import { useScanOnButton } from "../orders/use-scan-on-button.ts";
import { type StepProps, useSend, withCounts } from "../orders/use-send.ts";
import { words as ofOrders } from "../orders/words.ts";
import { BoxFields, boxOf, firstBox, type Values } from "./box-fields.tsx";
import type { Couriers, Packing } from "./data.ts";
import { PriceField } from "./price-field.tsx";
import { type Offer, usePrices } from "./prices.ts";
import { loadLabel } from "./print-label.ts";
import { words } from "./words.ts";

interface BookProps extends StepProps {
  couriers: Couriers;
  packing: Packing;
  otherWay: ReactNode;
}

/** Weighs a parcel, books it for one of the prices, prints its label and says that it was sent. */
export function Book({ couriers, packing, otherWay, ...props }: BookProps) {
  const { order, onChoose, onType } = props;
  const { boxes } = couriers;
  const text = useWords(words);
  const ofOrder = useWords(ofOrders);
  const { texts } = useUi();
  const money = useMoney();
  const { lines, counts: whole } = piecesOf(order);
  const book = useBook(props);

  const weightOf = ({ counts, box }: Pick<Values, "counts" | "box">) => {
    const empty = boxes.find(({ id }) => id === box)?.grams ?? 0;
    let sum = empty;
    for (const { line, quantity } of chosenOf(lines, counts)) {
      const one = packing.weights[line];
      if (typeof one !== "number") return null;
      sum += one * quantity;
    }
    return Math.round(sum);
  };
  const weigh = ({ grams, ...values }: Values) => (grams === undefined ? weightOf(values) : grams);

  const form = useForm<Values>({
    saved: { counts: whole, grams: undefined, offer: null, ...firstBox(boxes, packing.box) },
    check: (values) => ({
      counts: chosenOf(lines, values.counts).length ? undefined : ofOrder.nothing,
      grams: weigh(values) ? undefined : texts.form.missing,
    }),
    save: async ({ counts }): Promise<Refused<Values> | undefined> => {
      if (!chosen) return { mistakes: { offer: text.noPrices } };
      try {
        const outcome = await book(chosen, chosenOf(lines, counts));
        if (outcome === "failed" || outcome === "cancelled") await prices.askAgain();
        return undefined;
      } catch (error) {
        // Without an answer, the next press asks for the same booking, so nobody pays twice.
        if (error instanceof StaffRefusal) await prices.askAgain();
        throw error;
      }
    },
  });
  const { values } = form;
  const [grams, box] = [weigh(values), boxOf(values, boxes)];
  const prices = usePrices(order, couriers.couriers, grams && box ? { grams, box } : null);
  const { offers } = prices;
  const chosen = prices.isAsking
    ? undefined
    : (offers.find(({ key }) => key === values.offer) ??
      offers.find(({ service }) => service === packing.usual) ??
      offers[0]);

  const around = useScanOnButton((element) => element.querySelector("input")?.focus());
  useEffect(() => {
    // The number of a scale replaces the one that is there.
    around.current?.querySelector("input")?.select();
  }, [around]);
  const [last] = packing.bookings;
  const price = chosen ? money(chosen.price) : "";
  const told = ofOrder.sendWhy(order.buyer.name);
  return (
    <NextStep title={usePackTitle(order, values.counts)}>
      <div ref={around} className="text-foreground mt-3 grid gap-4">
        {order.missing > 0 && <Notice tone="waiting">{ofOrder.missingWhy(order.missing)}</Notice>}
        {couriers.couriers.map(
          ({ id, title, state }) =>
            state === "test" && (
              <Notice key={id} tone="waiting">
                {text.isTest(title)}
              </Notice>
            ),
        )}
        {last?.state === "failed" && (
          <Notice tone="bad">
            {last.because ? text.notBooked(last.because) : text.notBookedBefore(last.courier)}
          </Notice>
        )}
        <StepForm
          form={form}
          submit={price ? text.book(price) : text.bookOnly}
          needsPerson={{
            kind: "charge",
            consequence: price ? `${text.costs(price)} ${told}` : told,
          }}
          takesFocus
        >
          <BoxFields
            form={form}
            boxes={boxes}
            grams={grams}
            isKnown={weightOf(values) !== null}
            onType={onType}
          />
          <PriceField
            order={order}
            prices={prices}
            chosen={chosen}
            onChoose={(key) => form.change("offer", key)}
            error={chosen ? undefined : form.field("offer").error}
          />
          <Pieces
            order={order}
            counts={values.counts}
            onChange={(changed) => {
              form.change("counts", changed);
              onChoose(chosenOf(lines, changed));
            }}
            error={form.field("counts").error}
            otherWay={otherWay}
          />
          <p className="text-muted-foreground">{told}</p>
        </StepForm>
      </div>
    </NextStep>
  );
}

/** Books an offer. If that worked, it prints the label, sends the parcel and goes on. */
function useBook(props: StepProps) {
  const { order } = props;
  const { explain } = useUi();
  const client = useQueryClient();
  const send = useSend(props);
  return async ({ booking: id, id: offer }: Offer, items: Items) => {
    try {
      const { state, tracking, trackingUrl } = await api.call("couriers.book", {
        id,
        offer,
        items: withCounts(order, items),
      });
      if (state !== "booked") return state;
      try {
        const print = await loadLabel(id, nameOf(order));
        await send({ items, once: id, tracking: trackingUrl ?? tracking }, () => {
          print();
          return { label: id };
        });
      } catch (error) {
        // The label waits now, and the page shows that instead of this form.
        if (error instanceof Error) toast.error(explain(error));
      }
      return state;
    } finally {
      await refreshShopAndMoney(client);
    }
  };
}
