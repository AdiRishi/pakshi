import { math } from "@repo/definition/numbers/site";
import { wireMoney } from "@repo/definition/wire";
import {
  Button,
  Loaded,
  MoneyField,
  Notice,
  RadioField,
  Section,
  StepForm,
  useForm,
  useFormat,
  toast,
  type NeedsPerson,
  type Refused,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { ask, type Answer, type Question } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import { useWhoGivesBack } from "../../../money/refund-amount.tsx";
import { SecondStep } from "../../../money/second-step.tsx";
import { words as moneyWords } from "../../../money/words.ts";
import { useRefusalWords, useSettled } from "../../../mutations/use-recorded.ts";
import { useHasSecondStep } from "../../../shell/me.ts";
import type { Order } from "../../data.ts";
import type { OrderDecision } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import {
  isAboutOrder,
  lateParcel,
  left,
  toReview,
  useReceiptName,
  type Funding,
  type Payment,
} from "./options.ts";
import { words } from "./words.ts";

type Review = Answer<"orders.review_refund">;
type Intent = Question<"orders.review_refund">["for"];

interface ApprovalProps {
  submit: string;
  needsPerson: NeedsPerson;
  save: () => Promise<Refused<object> | void>;
  children: ReactNode;
  reviewAgain: () => void | Promise<void>;
}

export function Approval({ submit, needsPerson, save, children, reviewAgain }: ApprovalProps) {
  const text = useWords(words);
  const form = useForm({ saved: {}, save });
  return (
    <StepForm form={form} submit={submit} needsPerson={needsPerson}>
      {children}
      {form.problem && <Button label={text.again} onAction={reviewAgain} />}
    </StepForm>
  );
}

export function Amount({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div data-line="" className="flex flex-wrap justify-between gap-x-4 gap-y-1">
      <span className="min-w-0 wrap-anywhere">{name}</span>
      <span className="tabular-nums">{children}</span>
    </div>
  );
}

export function Credit({
  amount,
  creditAmount,
  goodwill,
}: Pick<Review, "amount" | "creditAmount"> & { goodwill: boolean }) {
  const money = useMoney();
  const text = useWords(words);
  const extra = creditAmount.$money[0];
  if (extra === amount.$money[0]) return null;
  return (
    <>
      <Amount name={text.priorCredit}>
        {money(math.fromWire(amount).minus(math.fromWire(creditAmount)).wire)}
      </Amount>
      {extra > 0 && (
        <Amount name={goodwill ? text.additional : text.newCredit}>{money(creditAmount)}</Amount>
      )}
    </>
  );
}

export function CreditNotes({
  credits,
  review = false,
}: Pick<Review, "credits"> & { review?: boolean }) {
  const text = useWords(words);
  const money = useMoney();
  if (!credits.length) return null;
  return (
    <span className="grid gap-1 wrap-anywhere tabular-nums">
      {review && <strong>{text.issueNotes(credits.length)}</strong>}
      {credits.map(({ number, amount, tax }, index) => {
        const value = text.noteAmount(money(amount), money(tax));
        const label = number === null ? text.notePending : text.note(number);
        return <span key={number ?? index}>{review ? value : `${label} · ${value}`}</span>;
      })}
    </span>
  );
}

export function Split({ order, funding, parts }: RefundProps & { parts: Review["parts"] }) {
  const receiptName = useReceiptName(order);
  const money = useMoney();
  const text = useWords(words);
  const byHand = useWhoGivesBack();
  return (
    <Section title={text.original}>
      {parts.map((part) => {
        const source = funding.payments.find((p) => p.id === part.payment);
        return (
          <div key={part.payment}>
            <Amount name={source ? receiptName(source) : text.source}>
              {source ? text.outOf(money(part.amount), money(source.amount)) : money(part.amount)}
            </Amount>
            {byHand(part) && <p className="text-muted-foreground">{byHand(part)}</p>}
          </div>
        );
      })}
    </Section>
  );
}

interface RefundProps {
  order: Order;
  funding: Funding;
}
/** A refund as staff approved it. The Runtime reviews it no more once it is approved. */
export interface Approved {
  readonly request: Question<"orders.review_refund">;
  readonly review: Review;
}
/** The page keeps the decision, or another review after a lost answer could refund a second time. */
interface DecidingProps extends RefundProps {
  deciding: OrderDecision<Approved>;
}

export function Goodwill({
  order,
  funding,
  payments,
  deciding,
}: DecidingProps & { payments: readonly Payment[] }) {
  const text = useWords(words);
  const labels = useWords(moneyWords);
  const receiptName = useReceiptName(order);
  const money = useMoney();
  const { moment } = useFormat();
  const [intent, setIntent] = useState<Intent>();
  const [credit, currency] = funding.credit.$money;
  const only = payments.length === 1 ? payments[0] : undefined;
  const receipt = (id: string | null) => payments.find((one) => one.id === id);
  const form = useForm<{ payment: string | null; amount: number | null }>({
    saved: { payment: only?.id ?? null, amount: only?.credit.$money[0] || null },
    required: ["payment", "amount"],
    check: ({ amount }) => ({
      amount: amount === null || amount <= 0 ? labels.aboveZero : undefined,
    }),
    save: async ({ payment, amount }) => {
      if (payment && amount)
        setIntent({ kind: "goodwill", payment, amount: wireMoney(amount, currency) });
    },
  });
  const selected = receipt(form.values.payment);
  const selectedCredit = selected?.credit.$money[0] ?? 0;
  const maximum = selected && (credit > selectedCredit ? selectedCredit : left(selected));
  const extra = (form.values.amount ?? 0) - selectedCredit;
  if (intent)
    return (
      <ReviewRefund
        order={order}
        funding={funding}
        intent={intent}
        deciding={deciding}
        edit={() => setIntent(undefined)}
      />
    );
  return (
    <Section title={credit ? text.refundCredit : text.goodwillLabel} description={text.unchanged}>
      <StepForm form={form} submit={text.refund}>
        <RadioField
          label={text.source}
          choices={payments.map((one) => ({
            value: one.id,
            label: [receiptName(one), money(one.amount), one.paidAt && moment(one.paidAt)]
              .filter(Boolean)
              .join(" · "),
            hint: credit
              ? text.creditAvailable(money(one.credit))
              : text.available(money(wireMoney(left(one), currency))),
          }))}
          {...form.field("payment")}
          onChange={(id) => {
            form.change("payment", id);
            if (credit) form.change("amount", receipt(id)?.credit.$money[0] ?? null);
          }}
        />
        <MoneyField
          label={text.amount}
          currency={currency}
          {...(maximum !== undefined && { max: maximum })}
          {...form.field("amount")}
        />
        {credit > 0 && selectedCredit === credit && extra > 0 && (
          <Amount name={text.additional}>{money(wireMoney(extra, currency))}</Amount>
        )}
      </StepForm>
    </Section>
  );
}

export function ReviewRefund({
  order,
  funding,
  intent,
  edit,
  deciding,
}: DecidingProps & { intent: Intent; edit?: () => void }) {
  const text = useWords(words);
  const money = useMoney();
  const settled = useSettled();
  const explain = useRefusalWords();
  const navigate = useNavigate();
  const ready = useHasSecondStep();
  const request = { id: order.id, for: intent };
  const review = useQuery({
    ...ask("orders.review_refund", request),
    enabled: ready,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const refusal = !review.data && isAboutOrder(review.error) ? review.error : undefined;
  const sent = refusal && deciding.unanswered.at(-1);
  const asked = sent?.request ?? request;
  return (
    <>
      {!ready && (
        <SecondStep
          onClose={() => {
            navigate({ to: "/orders/$order", params: { order: nameOf(order) } }).catch(reportError);
          }}
        >
          {null}
        </SecondStep>
      )}
      {edit && <Button label={text.edit} onAction={edit} />}
      {sent && refusal && (
        <Notice tone="waiting">{explain({ message: refusal.message, isUnsure: true })}</Notice>
      )}
      <Loaded from={toReview(review, sent?.review)}>
        {(reviewed) => {
          const { amount, creditAmount, tax, credits, parts, seen, shippingDeduction } = reviewed;
          const total = money(amount);
          const consequence = text.approve(total);
          const extra = creditAmount.$money[0];
          const late = parts.some((part) => lateParcel(order, part.payment));
          const credit = late ? text.lateCredit : text.credit;
          return (
            <>
              <Split order={order} funding={funding} parts={parts} />
              <Section title={text.refund}>
                {shippingDeduction && <p>{text.deduction(money(shippingDeduction))}</p>}
                <Amount name={<strong>{text.total}</strong>}>
                  <strong>{total}</strong>
                </Amount>
                <Credit
                  amount={amount}
                  creditAmount={creditAmount}
                  goodwill={asked.for.kind === "goodwill"}
                />
                {extra > 0 && (
                  <Amount name={extra === amount.$money[0] ? text.tax : text.newTax}>
                    {money(tax)}
                  </Amount>
                )}
                {asked.for.kind === "goodwill" && <p>{text.unchanged}</p>}
                <Approval
                  key={seen}
                  reviewAgain={async () => {
                    const { error } = await review.refetch();
                    if (error) throw error;
                  }}
                  submit={text.confirm(total)}
                  needsPerson={{ kind: "refund", consequence }}
                  save={() =>
                    deciding.run(
                      (decision) =>
                        decision.send(
                          "orders.approve_refund",
                          (once) => ({ ...asked, seen, once }),
                          { request: asked, review: reviewed },
                        ),
                      async (outcome) => {
                        if (outcome.status !== "saved" && outcome.status !== "saved_earlier")
                          return settled(outcome);
                        if (!deciding.isShown()) return undefined;
                        if (outcome.status === "saved_earlier")
                          toast.warning(outcome.refusal.message);
                        await navigate({
                          to: "/orders/$order",
                          params: { order: nameOf(order) },
                          replace: true,
                        });
                        return undefined;
                      },
                    )
                  }
                >
                  {credits.length > 1 ? (
                    <CreditNotes credits={credits} review />
                  ) : (
                    <p>
                      {!extra
                        ? text.noCredit
                        : credits.length
                          ? credit(money(creditAmount))
                          : consequence}
                    </p>
                  )}
                </Approval>
              </Section>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
