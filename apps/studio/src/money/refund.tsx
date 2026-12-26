import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import {
  Dialog,
  FormDialog,
  Loaded,
  MoneyField,
  Notice,
  RadioField,
  toast,
  useForm,
  useUi,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import { api, ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { refreshShopAndMoney, type Payment } from "./data.ts";
import { useBuyerName, useMoney, useNames } from "./names.ts";
import { useRefundWords, useWhoGivesBack } from "./refund-amount.tsx";
import { SecondStep } from "./second-step.tsx";
import { words } from "./words.ts";

interface RefundProps {
  payment: Pick<Payment, "id" | "title" | "buyer" | "isTest" | "left">;
  /** Begins with cancelling what they bought and no money, or with money alone. */
  begins?: "cancel" | "keep";
  onClose: () => void;
}

const isSameAmount = (one: WireMoney, other: WireMoney) => one.$money[0] === other.$money[0];

/** Gives all or a part of a payment back, and says before that what will happen. */
export function Refund({ onClose, ...props }: RefundProps) {
  const client = useQueryClient();
  // Also after an answer that got lost, and before anybody can refund once more.
  const close = () => {
    onClose();
    refreshShopAndMoney(client).catch(reportError);
  };
  return (
    <SecondStep onClose={close}>
      <AskRefund {...props} onClose={close} />
    </SecondStep>
  );
}

function AskRefund(props: RefundProps) {
  const { payment, begins, onClose } = props;
  const text = useWords(words);
  // It names this refund until the dialog closes, whatever is read again in between. If the first
  // answer gets lost, nothing goes back twice.
  const [once] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const readAgain = () => refreshShopAndMoney(client);
  const [leftFirst] = useState(payment.left);
  const prepared = useQuery({
    ...ask("money.prepare_refund", { payment: payment.id, once, left: payment.left }),
    placeholderData: keepPreviousData,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  // The page that leads here is older than a refund. Once it is read again, this asks again too.
  const isOld = prepared.error instanceof StaffRefusal && prepared.error.code === "condition";
  const readPayment = useEffectEvent(() => {
    readAgain().catch(reportError);
  });
  useEffect(() => {
    if (isOld) readPayment();
  }, [isOld]);
  if (prepared.data)
    return (
      <RefundForm
        {...props}
        once={once}
        prepared={prepared.data}
        isOther={!isSameAmount(leftFirst, payment.left)}
        readAgain={readAgain}
      />
    );
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={(begins === "cancel" ? text.cancelTitle : text.refundTitle)(payment.title)}
    >
      <Loaded from={prepared}>{() => null}</Loaded>
    </Dialog>
  );
}

interface RefundFormProps extends RefundProps {
  once: string;
  /** It is another one when a colleague or the bank was faster. */
  prepared: Answer<"money.prepare_refund">;
  /** The page behind says something else than when somebody opened this. */
  isOther: boolean;
  readAgain: () => Promise<void>;
}

function RefundForm({
  payment,
  begins,
  once,
  prepared,
  isOther,
  readAgain,
  onClose,
}: RefundFormProps) {
  const text = useWords(words);
  const { language } = useUi();
  const money = useMoney();
  const sayRefund = useRefundWords();
  const name = useBuyerName()(payment.buyer);
  const whoGivesBack = useWhoGivesBack();
  const { left, cancels, byHandAt, wasByHand, seen } = prepared;
  const { titleOf, labelOf, opened } = useNames(cancels?.records ?? [], cancels?.opens ?? null);
  const [, currency] = left.$money;
  const [seenFirst] = useState(seen);

  interface Asked {
    /** What somebody wrote in the place of the usual amount, in the smallest unit. */
    readonly typed: { readonly units: number | null } | null;
    readonly chosen: "ends" | "keeps" | null;
  }
  /** What the fields say together. */
  const read = ({ typed, chosen }: Asked) => {
    // Whoever writes an amount mostly means a part, and then people keep what they bought.
    const keeps = cancels === null || (chosen ?? (typed ? "keeps" : "ends")) === "keeps";
    const [most] = (keeps ? left : cancels.most).$money;
    const [usual] = (keeps ? left : cancels.usual).$money;
    return { keeps, most, units: typed ? typed.units : usual };
  };
  const form = useForm<Asked>({
    saved:
      begins === "cancel"
        ? { typed: { units: 0 }, chosen: "ends" }
        : { typed: null, chosen: begins === "keep" ? "keeps" : null },
    check: (asked) => {
      const { keeps, most, units } = read(asked);
      const isEnough = units !== null && (units > 0 || !keeps);
      if (isEnough && units <= most) return {};
      return { typed: isEnough ? text.tooMuch(money(wireMoney(most, currency))) : text.aboveZero };
    },
    save: async (asked) => {
      const { keeps, units } = read(asked);
      if (units === null) return undefined;
      const amount = wireMoney(units, currency);
      try {
        const refunding = { payment: payment.id, amount, keep: keeps, left, seen, once };
        await api.call("money.refund", refunding);
      } catch (error) {
        const isRefused = error instanceof StaffRefusal;
        // Without an answer, it may have worked. Nobody waits for that while the connection is gone.
        if (!isRefused) readAgain().catch(reportError);
        if (!isRefused || error.code !== "condition") throw error;
        await readAgain();
        return {};
      }
      const said = byHandAt
        ? text.nowByHand(money(amount), byHandAt)
        : (wasByHand ? text.nowYourself : text.refunded)(money(amount), name);
      toast.success(units > 0 ? said : text.cancelled);
      onClose();
      return undefined;
    },
  });

  const { keeps, most, units } = read(form.values);
  const amount = units === null || units > most ? undefined : wireMoney(units, currency);
  const isNothing = units === 0;
  // The bank took all of it already, so there is only something to cancel.
  const hasMoney = left.$money[0] > 0 || (cancels !== null && cancels.most.$money[0] > 0);

  const list = new Intl.ListFormat(language);
  const ends = cancels && [
    ...cancels.records.map((record) => text.recordIn(titleOf(record), labelOf(record.collection))),
    ...(cancels.order === null ? [] : [text.orderEnds(cancels.order)]),
    ...cancels.memberships.map(text.membershipEnds),
    ...(opened.length ? [text.accessEnds(list.format(opened))] : []),
  ];
  const others = keeps || !cancels ? [] : cancels.others.map(({ title }) => text.quoted(title));
  const goesBack = (all: NonNullable<typeof amount>) => {
    if (isNothing) return text.noMoney;
    return others.length && units === most
      ? text.allWith(money(all), name, list.format(others))
      : sayRefund(all, wireMoney(most, currency), name);
  };
  const happens = amount && [
    goesBack(amount),
    ends && (keeps ? text.theyKeep : text.isCancelled(list.format(ends))),
    !isNothing && whoGivesBack(prepared),
    payment.isTest && text.testWhy,
  ];
  const overlay = {
    isOpen: true,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen) onClose();
    },
    title: (begins === "cancel" ? text.cancelTitle : text.refundTitle)(payment.title),
  };
  if (prepared.given)
    return (
      <Dialog {...overlay}>
        <p>
          {prepared.given.$money[0] > 0 ? text.goesTo(money(prepared.given), name) : text.cancelled}
        </p>
      </Dialog>
    );
  if (!hasMoney && !ends)
    return (
      <Dialog {...overlay}>
        <p>{text.nothingLeft}</p>
      </Dialog>
    );
  return (
    <FormDialog
      {...overlay}
      form={form}
      submit={
        isNothing && !keeps
          ? text.cancel
          : text.refundConfirm(amount && !isNothing ? money(amount) : "")
      }
      needsPerson={{
        kind: "refund",
        consequence: happens ? happens.filter(Boolean).join(" ") : "",
      }}
    >
      {(isOther || seen !== seenFirst) && <Notice tone="waiting">{text.changedMeanwhile}</Notice>}
      {hasMoney && (
        <MoneyField
          label={text.howMuch}
          hint={text.atMost(money(wireMoney(most, currency)))}
          currency={currency}
          {...form.field("typed")}
          value={units}
          onChange={(next) => form.change("typed", { units: next })}
        />
      )}
      {ends && hasMoney && (
        <RadioField
          label={text.keepOrEnd}
          choices={[
            { value: "ends", label: text.ends, hint: list.format(ends) },
            { value: "keeps", label: text.keeps, hint: text.keepsHint },
          ]}
          {...form.field("chosen")}
          value={keeps ? "keeps" : "ends"}
        />
      )}
    </FormDialog>
  );
}
