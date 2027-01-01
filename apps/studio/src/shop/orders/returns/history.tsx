import { math } from "@repo/definition/numbers/site";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { Button, Loaded, Mark, Notice, Section, TextLink, useFormat } from "@repo/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import type { Answer } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import { SecondStep } from "../../../money/second-step.tsx";
import { useCan, useHasSecondStep } from "../../../shell/me.ts";
import type { Order } from "../../data.ts";
import { useOrderCall } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { type Funding, useOptions, useReceiptName } from "./options.ts";
import { Amount, Credit, CreditNotes } from "./refund.tsx";
import { Stock } from "./stock.tsx";
import { words } from "./words.ts";

export function Returns({ order, pendingOnly = false }: { order: Order; pendingOnly?: boolean }) {
  const text = useWords(words);
  const { canRefund, canExchange } = useOptions(order);
  const params = { order: nameOf(order) };
  return order.returns.map((one) => {
    if (!one.inspected || (pendingOnly && one.resolution)) return null;
    const inspection = one.id;
    return (
      <Stock key={inspection} order={order} inspection={one}>
        {one.resolution === null && (
          <div className="flex flex-wrap gap-2">
            {canRefund(one.from) && (
              <Button
                label={text.refund}
                link={
                  <Link
                    to="/orders/$order/returns"
                    params={params}
                    search={{ step: "refund", inspection }}
                  />
                }
              />
            )}
            {canExchange(one.from) && (
              <Button
                label={text.exchange}
                link={
                  <Link
                    to="/orders/$order/returns"
                    params={params}
                    search={{ step: "exchange", inspection }}
                  />
                }
              />
            )}
          </div>
        )}
      </Stock>
    );
  });
}

type Refund = Answer<"orders.refunds">[number];
type Part = Refund["parts"][number];

function Outcome({ id, part, label }: { id: string; part: Part; label: string }) {
  const text = useWords(words);
  const { moment } = useFormat();
  const call = useOrderCall();
  const amount = useMoney()(part.amount);
  const can = useCan()("payments.refund");
  const ready = useHasSecondStep();
  const [connect, setConnect] = useState(false);
  const input = { id, refund: part.refund };
  if (part.state === "confirmed") return <Mark tone="good">{text.confirmed(amount)}</Mark>;
  if (part.state === "by_hand")
    return (
      <Notice tone="waiting" title={text.byHand}>
        <TextLink link={<Link to="/payments/$id" params={{ id: part.payment }} />}>
          {text.view} · {amount}
        </TextLink>
      </Notice>
    );
  const pending = part.state === "pending";
  const retry = text.retry(amount);
  return (
    <Notice tone="waiting" title={pending ? text.pendingAmount(amount) : text.refused(amount)}>
      <p>{pending ? text.waiting : text.failed}</p>
      {pending && part.nextCheckAt !== null && <p>{text.checkAt(moment(part.nextCheckAt))}</p>}
      {can && (
        <div className="mt-2">
          {pending ? (
            <Button
              label={text.check}
              about={label}
              onAction={async () => {
                if (!ready) setConnect(true);
                else await call("orders.check_refund", input);
              }}
            />
          ) : (
            <Button
              label={retry}
              about={label}
              asks={{
                kind: "refund",
                question: text.retryQuestion(amount),
                confirm: retry,
                consequence: text.failed,
              }}
              onAction={async () => {
                if (!ready) setConnect(true);
                else await call("orders.retry_refund", input);
              }}
            />
          )}
          {connect && <SecondStep onClose={() => setConnect(false)}>{null}</SecondStep>}
        </div>
      )}
    </Notice>
  );
}

export function Refunds({
  order,
  funding,
  query,
}: {
  order: Order;
  funding: Funding;
  query: UseQueryResult<Answer<"orders.refunds">>;
}) {
  const text = useWords(words);
  const { moment } = useFormat();
  const money = useMoney();
  const receiptName = useReceiptName(order);
  const isGoodwill = (refund: Refund) =>
    refund.inspection === null && refund.approval !== order.cancellationApproval;
  return (
    <Loaded from={query}>
      {(refunds) => {
        if (!refunds.length) return null;
        const [paid, currency] = funding.paid.$money;
        const sumOf = (amounts: readonly WireMoney[]) =>
          math.sumOfMoney(currency, amounts.map(math.fromWire));
        const back = sumOf(refunds.map((one) => one.amount));
        const expected = back.units;
        const confirmed = sumOf(
          refunds
            .flatMap((one) => one.parts)
            .filter((one) => one.state === "confirmed")
            .map((one) => one.amount),
        ).units;
        const tax = order.tax?.$money?.[0];
        const backTax = sumOf(refunds.map((one) => one.tax));
        const done = confirmed === expected;
        const kept = math.fromWire(funding.retained).minus(math.fromWire(funding.goingBack));
        const retained = kept.units;
        const disputed = funding.disputed.$money[0];
        const reconciled = kept.plus(math.fromWire(funding.disputed), back).units === paid;
        return (
          <Section title={text.history}>
            {refunds.map((one) => (
              <div key={one.id} className="grid min-w-0 gap-3">
                <Amount
                  name={
                    <strong>
                      {!isGoodwill(one) || one.amount.$money[0] !== one.creditAmount.$money[0]
                        ? text.total
                        : text.goodwillLabel}
                    </strong>
                  }
                >
                  <strong>{money(one.amount)}</strong>
                </Amount>
                <Credit
                  amount={one.amount}
                  creditAmount={one.creditAmount}
                  goodwill={isGoodwill(one)}
                />
                <span className="text-muted-foreground">
                  {moment(one.at)}
                  <CreditNotes credits={one.credits} />
                </span>
                {one.parts.map((part) => {
                  const source = funding.payments.find((payment) => payment.id === part.payment);
                  const label = source ? receiptName(source) : text.source;
                  return (
                    <div className="grid gap-2" key={part.refund}>
                      <Amount
                        name={
                          <TextLink
                            link={<Link to="/payments/$id" params={{ id: part.payment }} />}
                          >
                            {label}
                          </TextLink>
                        }
                      >
                        {source && money(source.amount)}
                      </Amount>
                      <Outcome id={order.id} part={part} label={label} />
                    </div>
                  );
                })}
              </div>
            ))}
            {reconciled && (
              <>
                <div className="border-border grid gap-2 border-t pt-3">
                  {disputed > 0 && <Amount name={text.disputed}>{money(funding.disputed)}</Amount>}
                  <Amount name={done ? text.retained : text.expected}>
                    <strong>{money(wireMoney(retained, currency))}</strong>
                  </Amount>
                </div>
                {tax !== undefined && (
                  <Amount name={done ? text.remainingTax : text.expectedTax}>
                    {money(math.moneyOf(tax, currency).minus(backTax).wire)}
                  </Amount>
                )}
              </>
            )}
          </Section>
        );
      }}
    </Loaded>
  );
}

export function Claims({
  order,
  query,
}: {
  order: Order;
  query: UseQueryResult<Answer<"orders.claims">>;
}) {
  const text = useWords(words);
  const money = useMoney();
  const { moment } = useFormat();
  return (
    <Loaded from={query}>
      {(claims) =>
        claims.length ? (
          <Section title={text.claims}>
            {claims.map((claim) => {
              const own = claim.order === order.id;
              return (
                <div key={claim.id}>
                  {claim.kind === "replacement" ? (
                    <strong>
                      {text.replacedParcel(claim.parcel)} · {text.reasons[claim.reason]}
                    </strong>
                  ) : (
                    <Amount
                      name={
                        <TextLink
                          link={
                            <Link
                              to="/orders/$order"
                              params={{ order: own ? claim.replacement : claim.order }}
                            />
                          }
                        >
                          {own ? text.newOrder : text.originalOrder}
                        </TextLink>
                      }
                    >
                      {claim.difference && `${text.difference} · ${money(claim.difference)}`}
                    </Amount>
                  )}
                  <p className="text-muted-foreground">
                    {[moment(claim.at), claim.by].filter(Boolean).join(" · ")}
                  </p>
                </div>
              );
            })}
          </Section>
        ) : null
      }
    </Loaded>
  );
}
