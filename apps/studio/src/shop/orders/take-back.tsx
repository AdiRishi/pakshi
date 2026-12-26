import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Checkbox } from "../../components/checkbox.tsx";
import { Choices } from "../../components/choices.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { Group } from "../../fields/group.tsx";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import {
  amountBack,
  RefundAmount,
  useRefundWords,
  useWhoGivesBack,
  type TypedAmount,
} from "../../money/refund-amount.tsx";
import { SecondStep } from "../../money/second-step.tsx";
import { words as ofMoney } from "../../money/words.ts";
import { useCan, useHasSecondStep } from "../../shell/me.ts";
import { useSite } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { useShopCall } from "../use-shop-call.ts";
import { Counter } from "./counter.tsx";

/** Some things of an order come back, with their money or without. */
export function TakeBack({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const describe = useThings();
  const sayRefund = useRefundWords();
  const whoGivesBack = useWhoGivesBack();
  const hasSecondStep = useHasSecondStep();
  const can = useCan();
  const { id, buyer, status, canComeBack } = order;
  const payment = order.payment ?? "";
  const isHere = status === "to_send" || status === "to_collect" || status === "ready";
  const lines = order.lines.filter(({ left }) => left > 0);
  const isOne = lines.length === 1 && lines[0]?.left === 1;
  // It names this click, so that nothing comes back twice if the first answer gets lost.
  const [once] = useState(() => crypto.randomUUID());
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(
    () => new Map(isOne ? lines.map((line) => [line.id, 1]) : []),
  );
  const [restock, setRestock] = useState(true);
  const [choice, setChoice] = useState<"refund" | "keep">();
  const [typed, setTyped] = useState<TypedAmount>();
  const [tried, setTried] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);

  const chosen = lines.flatMap((line) => {
    const quantity = counts.get(line.id) ?? 0;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  const things = chosen.map(({ id: line, quantity }) => ({ line, quantity, restock }));
  const isAll = lines.every(({ id: line, left }) => counts.get(line) === left);

  const canRefund = can("payments.refund") && status !== "cancelled";
  const prepared = useQuery({
    ...ask("money.prepare_refund", { payment, left: null }),
    staleTime: 0,
    enabled: canRefund,
  });
  const currency = useSite().shop?.currency ?? "";
  const [none, most = none] = [wireMoney(0, currency), prepared.data?.left];
  const isEmpty = prepared.isSuccess && most.$money[0] === 0;
  const pays = canRefund && (choice ?? (isEmpty ? "keep" : "refund")) === "refund";
  const price = useQuery({
    ...ask("orders.price_of", { id, things }),
    enabled: pays && things.length > 0,
    placeholderData: keepPreviousData,
  });
  const paid = (things.length > 0 && price.data) || none;
  const refund = { typed, usual: paid.$money[0] > most.$money[0] ? most : paid, most };
  const amount = pays ? amountBack(refund) : undefined;
  // Until then the amount is the one of what was chosen before.
  const isAsking = prepared.isLoading || (pays && !typed && price.isFetching);

  const done = () => {
    toasts.add({
      title: amount
        ? t("takeBack.doneWithMoney", { amount: money(amount), name: buyer.name })
        : t("takeBack.done"),
    });
    onClose();
  };
  const take = useShopCall("orders.take_back", done);
  const takeAndRefund = useShopCall("orders.take_back_and_refund", done);
  const error = take.error ?? takeAndRefund.error ?? prepared.error;

  const form = (
    <FormDialog
      title={t("takeBack.title")}
      description={t(isHere ? "takeBack.helpUnsent" : "takeBack.help")}
      action={
        amount ? t("takeBack.confirmWithMoney", { amount: money(amount) }) : t("takeBack.confirm")
      }
      danger={pays}
      pending={isAsking || take.isPending || takeAndRefund.isPending}
      problem={error ? explain(error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!things.length) return;
        if (!pays) take.mutate({ id, once, things });
        else if (amount && hasSecondStep) takeAndRefund.mutate({ id, once, things, amount });
        else if (amount) setIsConnecting(true);
      }}
    >
      <Group
        label={t("takeBack.what")}
        error={tried && !things.length ? t("takeBack.nothing") : undefined}
      >
        <ul className="divide-line border-line divide-y border-y">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 wrap-anywhere">{nameOfThing(line)}</span>
              <Counter
                name={nameOfThing(line)}
                value={counts.get(line.id) ?? 0}
                most={line.left}
                onChange={(next) => {
                  setCounts(new Map([...counts, [line.id, next]]));
                  setTyped(undefined);
                }}
              />
            </li>
          ))}
        </ul>
      </Group>
      <Checkbox
        label={t("takeBack.restock")}
        help={t("takeBack.restockHelp")}
        checked={restock}
        onChange={setRestock}
      />
      {canRefund && (
        <Choices
          label={t("takeBack.money")}
          value={pays ? "refund" : "keep"}
          onChange={setChoice}
          options={[
            { value: "refund", label: t("takeBack.refund") },
            { value: "keep", label: t("takeBack.noRefund") },
          ]}
        />
      )}
      {pays && (
        <RefundAmount
          {...refund}
          help={t("takeBack.amountHelp")}
          tried={tried && things.length > 0}
          onType={setTyped}
        />
      )}
      <output className="bg-wash block rounded-xl px-4 py-3 text-pretty">
        <span className="sr-only">{ofPayments.summary}: </span>
        {things.length === 0
          ? t("takeBack.nothing")
          : [
              t(restock ? "takeBack.comesBack" : "takeBack.isGone", { things: describe(chosen) }),
              !pays && t("takeBack.noMoney"),
              amount && sayRefund(amount, most, buyer.name),
              amount && prepared.data && whoGivesBack(prepared.data),
              isAll && canComeBack === "some" && t("takeBack.rather"),
            ]
              .filter(Boolean)
              .join(" ")}
      </output>
    </FormDialog>
  );
  // Back from there, what somebody chose is still here.
  return isConnecting ? (
    <SecondStep onClose={() => setIsConnecting(false)}>{form}</SecondStep>
  ) : (
    form
  );
}
