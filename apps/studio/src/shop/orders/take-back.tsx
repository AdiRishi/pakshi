import { wireMoney } from "@repo/definition";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { IconButton } from "../../components/button.tsx";
import { Checkbox } from "../../components/checkbox.tsx";
import { Choices } from "../../components/choices.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { Group } from "../../fields/group.tsx";
import { useAmounts } from "../../money/amounts.ts";
import { SecondStep } from "../../money/second-step.tsx";
import { useMoney } from "../../money/words.ts";
import { useMe } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { countOf, nameOfThing, useThings } from "../words.ts";
import { leftIn } from "./parts.ts";
import { useStep } from "./use-step.ts";

/** Some things of an order come back, with their money or without. */
export function TakeBack({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const money = useMoney();
  const describe = useThings();
  const { areas, passedSecondStep } = useMe();
  const { id, buyer, payment, total, status } = order;
  const [, currency] = total.$money;
  const amounts = useAmounts(currency);
  // It names this click, so that nothing comes back twice if the first answer gets lost.
  const [once] = useState(() => crypto.randomUUID());
  const lines = leftIn(order);
  const [only] = lines;
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(
    () => new Map(only && lines.length === 1 && only.left === 1 ? [[only.id, 1]] : []),
  );
  const [restock, setRestock] = useState(true);
  const canRefund = areas.includes("money") && status !== "cancelled";
  const [pays, setPays] = useState(canRefund);
  const [typed, setTyped] = useState<string>();
  const [tried, setTried] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const chosen = lines.flatMap((line) => {
    const quantity = counts.get(line.id) ?? 0;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  const things = chosen.map(({ id: line, quantity }) => ({ line, quantity, restock }));
  const price = useQuery({
    ...ask("shop.price_things", { id, things }),
    enabled: pays && things.length > 0,
    placeholderData: keepPreviousData,
  });
  const prepared = useQuery({ ...ask("money.prepare_refund", { payment }), enabled: canRefund });
  const usual = things.length ? (price.data?.$money[0] ?? 0) : 0;
  const most = prepared.data?.left.$money[0] ?? 0;
  const minor = typed === undefined ? Math.min(usual, most) : (amounts.read(typed)?.$money[0] ?? 0);
  const amount = wireMoney(minor, currency);
  const isTooMuch = minor > most;
  const isAmountFine = !pays || (minor > 0 && !isTooMuch);
  const isAll = countOf(chosen) === countOf(lines.map(({ left }) => ({ quantity: left })));

  const done = () => {
    toasts.add({
      title: pays
        ? t("takeBack.doneWithMoney", { amount: money(amount), name: buyer.name })
        : t("takeBack.done"),
    });
    onClose();
  };
  const take = useStep("shop.take_back", done);
  const refund = useStep("shop.take_back_and_refund", done);
  const error = take.error ?? refund.error ?? prepared.error;

  const form = (
    <FormDialog
      title={t("takeBack.title")}
      description={t(status === "paid" ? "takeBack.helpUnsent" : "takeBack.help")}
      action={
        pays && isAmountFine
          ? t("takeBack.confirmWithMoney", { amount: money(amount) })
          : t("takeBack.confirm")
      }
      danger={pays}
      pending={take.isPending || refund.isPending}
      problem={error ? explain(error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!things.length || !isAmountFine) return;
        if (!pays) take.mutate({ id, once, things });
        else if (passedSecondStep) refund.mutate({ id, once, things, amount });
        else setIsSigningIn(true);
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
          onChange={(next) => setPays(next === "refund")}
          options={[
            { value: "refund", label: t("takeBack.refund") },
            { value: "keep", label: t("takeBack.noRefund") },
          ]}
        />
      )}
      {pays && (
        <TextField
          label={t("refund.amount")}
          tag={t("refund.of", { amount: money(wireMoney(most, currency)) })}
          help={t("takeBack.amountHelp")}
          inputMode="decimal"
          autoComplete="off"
          value={typed ?? amounts.write(amount)}
          onFocus={({ target }) => target.select()}
          onChange={({ target }) => setTyped(target.value)}
          error={
            isTooMuch
              ? t("refund.tooMuch", { amount: money(wireMoney(most, currency)) })
              : tried && things.length > 0 && !isAmountFine
                ? t("fields.notDecimal")
                : undefined
          }
        />
      )}
      <output className="bg-wash block rounded-xl px-4 py-3 text-pretty">
        <span className="sr-only">{t("refund.summary")}: </span>
        {things.length === 0
          ? t("takeBack.nothing")
          : [
              t(restock ? "takeBack.comesBack" : "takeBack.isGone", { things: describe(chosen) }),
              pays
                ? isAmountFine &&
                  t(minor < most ? "refund.some" : "refund.all", {
                    amount: money(amount),
                    name: buyer.name,
                    rest: money(wireMoney(most - minor, currency)),
                  })
                : t("takeBack.noMoney"),
              pays &&
                prepared.data?.byHandAt &&
                t("refund.byHand", { provider: prepared.data.byHandAt }),
              isAll && status === "paid" && t("takeBack.rather"),
            ]
              .filter(Boolean)
              .join(" ")}
      </output>
    </FormDialog>
  );
  // Back from there, what somebody chose is still here.
  return isSigningIn ? <SecondStep onClose={() => setIsSigningIn(false)}>{form}</SecondStep> : form;
}

interface CounterProps {
  name: string;
  value: number;
  most: number;
  onChange: (value: number) => void;
}

/** A small number that is quicker to press than to type. */
function Counter({ name, value, most, onChange }: CounterProps) {
  const { t } = useTranslation();
  return (
    <fieldset aria-label={name} className="flex shrink-0 items-center gap-1">
      <IconButton
        label={t("takeBack.less", { name })}
        disabled={value === 0}
        focusableWhenDisabled
        onClick={() => onChange(Math.max(0, value - 1))}
      >
        <Minus aria-hidden />
      </IconButton>
      <output className="min-w-14 text-center">
        {t("takeBack.count", { count: value, most })}
      </output>
      <IconButton
        label={t("takeBack.more", { name })}
        disabled={value === most}
        focusableWhenDisabled
        onClick={() => onChange(Math.min(most, value + 1))}
      >
        <Plus aria-hidden />
      </IconButton>
    </fieldset>
  );
}
