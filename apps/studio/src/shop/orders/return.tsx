import { wireMoney } from "@repo/definition/wire";
import { CheckField, FormDialog, MoneyField, Notice, RadioField, toast, useForm } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useRefundWords, useWhoGivesBack } from "../../money/refund-amount.tsx";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import { useCan, useHasSecondStep } from "../../shell/me.ts";
import { useSite } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { type Chosen, chosenOf, Counts } from "./counts.tsx";
import type { Parcel } from "./parcel-list.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface ReturnProps {
  order: Order;
  /** `shelf`: it never leaves. `buyer`: it came back. Or a parcel that didn't arrive, with all of it. */
  from: "shelf" | "buyer" | Parcel;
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
  const whoGivesBack = useWhoGivesBack();
  const hasSecondStep = useHasSecondStep();
  const call = useOrderCall();
  const describe = useThings();
  const currency = useSite().shop?.currency ?? "";
  const { id, buyer, status, canLeaveOut } = order;
  const isHere = from === "shelf";
  const parcel = typeof from === "string" ? null : from;
  const mostOf = ({ id: line, toSend, withBuyer }: Order["lines"][number]) =>
    parcel
      ? (parcel.things.find((thing) => thing.line === line)?.quantity ?? 0)
      : isHere
        ? toSend
        : withBuyer;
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
    (from === "buyer" || order.canRefundUnsent);
  const prepared = useQuery({
    ...ask("money.prepare_refund", { payment: order.payment ?? "", left: null }),
    staleTime: 0,
    enabled: canRefund,
  });
  const most = prepared.data?.left ?? wireMoney(0, currency);
  const [mostUnits] = most.$money;
  const paysIn = ({ money: chosen }: Asked) =>
    canRefund && (chosen ?? (mostUnits > 0 ? "refund" : "keep")) === "refund";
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
      typed: paysIn(asked) && !amountIn(asked) ? ofPayments.aboveZero : undefined,
    }),
    save: async (asked) => {
      const things = thingsIn(asked);
      const amount = paysIn(asked) ? amountIn(asked) : undefined;
      if (amount && !hasSecondStep) {
        setIsConnecting(true);
        return;
      }
      if (typeof from !== "string") {
        const what = { id, once, parcel: from.number };
        if (amount) await call("orders.cancel_parcel_and_refund", { ...what, amount });
        else await call("orders.cancel_parcel", what);
      } else if (amount)
        await call("orders.take_back_and_refund", { id, once, from, things, amount });
      else await call("orders.take_back", { id, once, from, things });
      toast.success(amount ? text.isRefunded(money(amount), buyer.name) : text.isNoted);
      onClose();
    },
  });
  const { values } = form;
  const things = thingsIn(values);
  const pays = paysIn(values);
  const price = useQuery({
    ...ask("orders.price_of", { id, from: from === "buyer" ? from : "shelf", things }),
    enabled: pays && things.length > 0,
    placeholderData: keepPreviousData,
  });
  const usual = things.length ? Math.min(price.data?.$money[0] ?? 0, mostUnits) : 0;
  function amountIn({ typed }: Asked) {
    const units = typed ? typed.units : usual;
    return units !== null && units > 0 && units <= mostUnits
      ? wireMoney(units, currency)
      : undefined;
  }
  const amount = pays ? amountIn(values) : undefined;
  // Until then the amount is the one of what was chosen before.
  const isAsking = prepared.isLoading || (pays && !values.typed && price.isFetching);
  const isAll = lines.every((line) => values.counts[line.id] === mostOf(line));
  const happens = [
    amount ? sayRefund(amount, most, buyer.name) : text.noMoney,
    amount && prepared.data && whoGivesBack(prepared.data),
  ];

  const dialog = (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={{ ...form, isSaving: form.isSaving || isAsking }}
      title={parcel ? text.cancelParcelTitle : isHere ? text.leaveOutTitle : text.returnTitle}
      description={
        parcel
          ? text.cancelParcelHelp(
              describe(lines.map((line) => ({ ...line, quantity: mostOf(line) }))),
            )
          : isHere
            ? text.leaveOutHelp
            : text.returnHelp
      }
      submit={amount ? text.confirmRefund(money(amount)) : text.confirmReturn}
      needsPerson={
        pays && things.length
          ? { kind: "refund", consequence: happens.filter(Boolean).join(" ") }
          : undefined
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
      {canRefund && (
        <RadioField
          label={text.money}
          choices={[
            { value: "refund", label: text.withRefund },
            { value: "keep", label: text.noRefund },
          ]}
          {...form.field("money")}
          value={pays ? "refund" : "keep"}
        />
      )}
      {pays && things.length > 0 && (
        <MoneyField
          label={text.amount}
          hint={text.amountHint(money(most))}
          currency={currency}
          max={mostUnits}
          {...form.field("typed")}
          value={values.typed ? values.typed.units : usual}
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
