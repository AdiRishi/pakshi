import { dayOf } from "@repo/definition/values";
import { CopyButton, Facts, Mark, Section, TextLink, useFormat, type Tone } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { words as byHand } from "./by-hand/words.ts";
import type { Payment } from "./data.ts";
import { PayoutMark } from "./marks.tsx";
import { useBuyerName, useMoney } from "./names.ts";
import { words } from "./payment-words.ts";
import { words as ofMoney } from "./words.ts";

interface MoneyRow {
  readonly id: string;
  readonly title: ReactNode;
  readonly amount: string;
  readonly mark?: ReactNode;
  readonly details: readonly ReactNode[];
}

/** Sums under each other, each with where it stands and what proves it. */
export const MoneyRows = ({ label, rows }: { label: string; rows: readonly MoneyRow[] }) => (
  <ul aria-label={label} className="border-border divide-border divide-y border-y">
    {rows.map(({ id, title, amount, mark, details }) => (
      <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-2.5">
        <span className="font-semibold wrap-anywhere">{title}</span>
        <span className="text-end font-semibold tabular-nums">{amount}</span>
        <span className="text-muted-foreground col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {mark && <span className="text-foreground">{mark}</span>}
          {details.map(
            (detail, index) =>
              detail && (
                // They never change places.
                // oxlint-disable-next-line react/no-array-index-key
                <span key={index} className="min-w-0 text-pretty wrap-anywhere">
                  {detail}
                </span>
              ),
          )}
        </span>
      </li>
    ))}
  </ul>
);

/** The provider's own name for something, to look it up there. */
export function ProviderReference({
  provider,
  reference,
}: Record<"provider" | "reference", string>) {
  const text = useWords(words);
  return (
    <span className="inline-flex items-center gap-1">
      <span className="wrap-anywhere select-all">
        {provider} {reference}
      </span>
      <CopyButton text={reference} label={text.copyReference} />
    </span>
  );
}

const attemptTones: Record<Payment["attempts"][number]["state"], Tone> = {
  asked: "waiting",
  open: "neutral",
  processing: "neutral",
  late: "neutral",
  paid: "good",
  failed: "bad",
};

/** Each time that somebody tried to pay, the latest first. */
export function Attempts({ attempts }: Pick<Payment, "attempts">) {
  const text = useWords(words);
  const { ways } = useWords(byHand);
  const { moment, momentInside } = useFormat();
  const money = useMoney();
  if (!attempts.length) return null;
  return (
    <Section title={text.attempts}>
      <MoneyRows
        label={text.attempts}
        rows={attempts.toReversed().map((one) => ({
          id: one.id,
          title: one.byHand ? ways[one.byHand] : text.attemptKind[one.kind],
          amount: money(one.amount),
          mark:
            one.silentSince !== null ? (
              <Mark tone="waiting">{text.attemptState.asked}</Mark>
            ) : (
              <Mark tone={attemptTones[one.state]}>{text.attemptState[one.state]}</Mark>
            ),
          details: [
            moment(one.endedAt ?? one.startedAt),
            one.provider !== null &&
              (one.reference === null ? (
                one.provider
              ) : (
                <ProviderReference provider={one.provider} reference={one.reference} />
              )),
            one.until !== null && text.lateUntil(momentInside(one.until)),
            (one.silentSince !== null || one.state === "processing") &&
              one.looksAt !== null &&
              text.looksAt(momentInside(one.looksAt)),
          ],
        }))}
      />
    </Section>
  );
}

/** What the bank account got of a payment, and in which payout. */
export function Settled({ settled }: Pick<Payment, "settled">) {
  const text = useWords(words);
  const { day } = useFormat();
  const { timeZone } = useClock();
  const money = useMoney();
  if (!settled.length) return null;
  return (
    <Section title={text.settled} description={text.settledWhy}>
      <MoneyRows
        label={text.settled}
        rows={settled.map((one) => ({
          id: one.id,
          title: (
            <TextLink link={<Link to="/payments/payouts/$id" params={{ id: one.payout }} />}>
              {text.payoutOf(day(dayOf(one.at, timeZone)))}
            </TextLink>
          ),
          amount: money(one.amount),
          mark: <PayoutMark state={one.state} />,
          details: [
            text.settledKind[one.kind],
            one.fee.$money[0] !== 0 && text.fee(money(one.fee)),
            one.reference,
          ],
        }))}
      />
    </Section>
  );
}

const refundTones: Record<Payment["refunds"][number]["state"], Tone> = {
  asked: "neutral",
  processing: "neutral",
  done: "good",
  failed: "bad",
  by_hand: "waiting",
  won: "good",
};

/** What went back, why, and what proves that it did. */
export function Refunds({ refunds }: Pick<Payment, "refunds">) {
  const { refunds: title, refundState } = useWords(ofMoney);
  const text = useWords(words);
  const { momentInside } = useFormat();
  const money = useMoney();
  if (!refunds.length) return null;
  return (
    <Section title={title}>
      <MoneyRows
        label={title}
        rows={refunds.map((one) => ({
          id: one.id,
          title: one.why,
          amount: money(one.amount),
          mark: <Mark tone={refundTones[one.state]}>{refundState[one.state]}</Mark>,
          details: [
            text.notedAt(momentInside(one.at)),
            one.doneAt !== null && text.doneAt(momentInside(one.doneAt)),
            one.provider !== null && one.reference !== null && (
              <ProviderReference provider={one.provider} reference={one.reference} />
            ),
            one.other !== null && (
              <TextLink link={<Link to="/payments/$id" params={{ id: one.other }} />}>
                {text.otherPayment}
              </TextLink>
            ),
          ],
        }))}
      />
    </Section>
  );
}

/** What the buyer accepted on the payment page, which a later change of the price doesn't touch. */
export function Agreement({ payment }: { payment: Payment }) {
  const text = useWords(words);
  const { every, what } = useWords(ofMoney);
  const { moment } = useFormat();
  const money = useMoney();
  const nameOf = useBuyerName();
  const { agreed, subscription } = payment;
  if (!agreed && (subscription === null || payment.byHand)) return null;
  const plan = subscription !== null && (
    <TextLink link={<Link to="/payments/memberships/$id" params={{ id: subscription }} />}>
      {text.seePlan}
    </TextLink>
  );
  return (
    <Section title={text.agreed}>
      {agreed ? (
        <Facts
          items={[
            [what, agreed.title],
            [text.agreedAt, moment(agreed.at)],
            [text.agreedBy, nameOf(agreed.by)],
            [
              text.price,
              agreed.every ? every[agreed.every](money(agreed.price)) : money(agreed.price),
            ],
            [text.firstPrice, agreed.firstPrice && money(agreed.firstPrice)],
            [
              text.renews,
              agreed.every && (agreed.most ? text.renewsUpTo(money(agreed.most)) : text.renewsNot),
            ],
          ]}
        />
      ) : (
        <p className="text-muted-foreground">{text.noAgreement}</p>
      )}
      {plan}
    </Section>
  );
}
