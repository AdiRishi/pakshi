import { wireMoney } from "@repo/definition/wire";
import {
  CheckField,
  FormDialog,
  MoneyField,
  Notice,
  RadioField,
  toast,
  useForm,
  useUi,
  type Refused,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useRefundWords } from "../../money/refund-amount.tsx";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import { useCan, useHasSecondStep } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { type Chosen, chosenOf, Counts } from "./counts.tsx";
import type { Parcel } from "./parcel-list.tsx";
import { mayNeedManualRefund } from "./returns/options.ts";
import { words as returnWords } from "./returns/words.ts";
import { useOrderCall, useOrderDecision } from "./use-order-call.ts";
import { words } from "./words.ts";

interface ReturnProps {
  order: Pick<
    Order,
    "id" | "buyer" | "lines" | "status" | "canLeaveOut" | "payment" | "canRefundUnsent"
  >;
  /** Items left on the shelf or lost in transit. */
  from: "shelf" | Parcel;
  onClose: () => void;
}

interface Asked {
  /** How many of each line, by its ID. */
  readonly counts: Chosen;
  readonly restock: boolean;
  readonly money: "refund" | "keep" | null;
  /** What somebody wrote in the place of the usual amount, in the smallest unit. */
  readonly typed: { readonly units: number | null } | null;
}

/** Some things of an order come back, or can't be sent, with their money or without. */
export function Return({ order, from, onClose }: ReturnProps) {
  const text = useWords(words);
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const sayRefund = useRefundWords();
  const returns = useWords(returnWords);
  const hasSecondStep = useHasSecondStep();
  const call = useOrderCall();
  const { run, settled } = useOrderDecision(order.id);
  const describe = useThings();
  const { texts } = useUi();
  const { id, buyer, status, canLeaveOut } = order;
  const isHere = from === "shelf";
  const parcel = typeof from === "string" ? null : from;
  const mostOf = ({ id: line, toSend }: Order["lines"][number]) =>
    parcel ? (parcel.things.find((thing) => thing.line === line)?.quantity ?? 0) : toSend;
  const lines = order.lines.filter((line) => mostOf(line) > 0);
  const [only] = lines;
  const isOne = lines.length === 1 && only !== undefined && mostOf(only) === 1;
  // It names this dialog, so that nothing comes back twice if the first answer gets lost.
  const [once] = useState(() => crypto.randomUUID());
  const [isConnecting, setIsConnecting] = useState(false);

  const canRefund =
    useCan()("payments.refund") &&
    status !== "cancelled" &&
    order.payment !== null &&
    order.canRefundUnsent;
  const prepared = useQuery({
    ...ask("orders.prepare_cancel", { id }),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    enabled: canRefund,
  });
  const quote = prepared.isSuccess && !prepared.isFetching ? prepared.data : undefined;
  const most = quote?.left;
  const defaultChoice = most ? (most.$money[0] > 0 ? "refund" : "keep") : null;
  const hasPhysicalPieces = (counts: Chosen) =>
    !isHere || lines.some((line) => (counts[line.id] ?? 0) > line.waiting + line.missing);
  const thingsIn = ({ counts, restock }: Asked) => {
    const putBack = restock || !hasPhysicalPieces(counts);
    return chosenOf(lines, counts).map((one) => ({ ...one, restock: putBack }));
  };

  const form = useForm<Asked>({
    saved: {
      counts: parcel
        ? Object.fromEntries(lines.map((line) => [line.id, mostOf(line)]))
        : isOne
          ? { [only.id]: 1 }
          : {},
      restock: true,
      money: null,
      typed: null,
    },
    check: (asked) => ({
      counts: thingsIn(asked).length ? undefined : text.nothing,
    }),
    save: async (): Promise<Refused<Asked> | void> => {
      if (choice !== "keep" && !amount) return { mistakes: { typed: ofPayments.aboveZero } };
      if (amount && !hasSecondStep) {
        setIsConnecting(true);
        return;
      }
      if (typeof from !== "string") {
        const what = { id, once, parcel: from.number };
        if (amount) await call("orders.cancel_parcel_and_refund", { ...what, amount });
        else await call("orders.cancel_parcel", what);
      } else {
        const outcome = await run((decision) =>
          amount
            ? decision.send("orders.take_back_and_refund", (key) => ({
                id,
                once: key,
                from,
                things,
                amount,
              }))
            : decision.send("orders.take_back", (key) => ({ id, once: key, from, things })),
        );
        const problem = settled(outcome);
        if (problem) return problem;
      }
      toast.success(amount ? text.isRefunded(money(amount), buyer.name) : text.isNoted);
      onClose();
    },
  });
  const { values } = form;
  const things = thingsIn(values);
  const choice = canRefund ? (values.money ?? defaultChoice) : "keep";
  const needsPrice = choice === "refund" && most !== undefined && things.length > 0;
  const price = useQuery({
    ...ask("orders.price_of", { id, from: "shelf", things }),
    enabled: needsPrice,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const priced = needsPrice && price.isSuccess && !price.isFetching;
  const usual = priced ? Math.min(price.data.$money[0], most.$money[0]) : null;
  const units = values.typed ? values.typed.units : usual;
  const amount =
    priced && units !== null && units > 0 && units <= most.$money[0]
      ? wireMoney(units, most.$money[1])
      : undefined;
  const failed =
    choice !== "keep" && prepared.error ? prepared : needsPrice && price.error ? price : null;
  const retry = async () => {
    await failed?.refetch();
  };
  const isAsking = choice !== "keep" && (!quote || (needsPrice && !priced));
  const isAll = lines.every((line) => values.counts[line.id] === mostOf(line));
  const happens = amount &&
    quote && [
      sayRefund(amount, quote.left, buyer.name),
      mayNeedManualRefund(quote) && text.checkRefunds(returns.history, returns.byHand),
    ];

  const submit = amount
    ? text.confirmRefund(money(amount))
    : choice === "keep"
      ? text.confirmReturn
      : text.withRefund;

  const dialog = (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={{ ...form, isReceiving: isAsking }}
      title={parcel ? text.cancelParcelTitle : text.leaveOutTitle}
      description={
        parcel
          ? text.cancelParcelHelp(
              describe(lines.map((line) => ({ ...line, quantity: mostOf(line) }))),
            )
          : text.leaveOutHelp
      }
      submit={failed ? undefined : submit}
      needsPerson={
        happens ? { kind: "refund", consequence: happens.filter(Boolean).join(" ") } : undefined
      }
    >
      {!parcel && (
        <Counts
          lines={lines}
          mostOf={mostOf}
          counts={values.counts}
          onChange={(counts) => {
            form.change("counts", counts);
            form.change("typed", null);
          }}
          error={form.field("counts").error}
        />
      )}
      {isAll && isHere && canLeaveOut === "some" && <Notice tone="waiting">{text.rather}</Notice>}
      {!parcel && hasPhysicalPieces(values.counts) && (
        <CheckField label={text.restock} hint={text.restockHint} {...form.field("restock")} />
      )}
      {canRefund ? (
        <RadioField
          label={text.money}
          choices={[
            { value: "refund", label: text.withRefund },
            { value: "keep", label: text.noRefund },
          ]}
          {...form.field("money")}
          value={choice}
        />
      ) : (
        <p>{ofPayments.noMoney}</p>
      )}
      {failed && (
        <Notice tone="bad" actions={[{ label: texts.tryAgain, onAction: retry }]}>
          {failed === prepared ? text.balanceFailed : text.priceFailed}
        </Notice>
      )}
      {priced && (
        <MoneyField
          label={text.amount}
          hint={text.amountHint(money(most))}
          currency={most.$money[1]}
          max={most.$money[0]}
          {...form.field("typed")}
          value={units}
          onChange={(units) => form.change("typed", { units })}
        />
      )}
    </FormDialog>
  );
  // Back from there, what somebody chose is still here.
  return isConnecting ? (
    <SecondStep onClose={() => setIsConnecting(false)}>{dialog}</SecondStep>
  ) : (
    dialog
  );
}
