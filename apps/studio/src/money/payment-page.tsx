import { labelOf } from "@repo/definition";
import { math } from "@repo/definition/numbers/site";
import { dayOf, dayText } from "@repo/definition/time";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Facts,
  Figure,
  Figures,
  Loaded,
  NextStep,
  Notice,
  Section,
  TextLink,
  toast,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Copy, Mail, Undo2 } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api, ask } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { type Titles } from "../fields/describe.ts";
import { Reference } from "../fields/show.tsx";
import { useWords } from "../i18n/words.ts";
import { InvoiceLinks, useInvoicesOf } from "../invoices/of-payment.tsx";
import { words as ofInvoices } from "../invoices/words.ts";
import { backToList } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { useMayOpen, usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { historyWords } from "../shop/orders/history-words.ts";
import { progressWords } from "../shop/orders/progress-words.ts";
import { OwnAlerts } from "./alerts.tsx";
import { Buyer } from "./buyer.tsx";
import { useByHand } from "./by-hand/use-by-hand.tsx";
import { words as byHandWords } from "./by-hand/words.ts";
import { refreshShopAndMoney, type Payment } from "./data.ts";
import { Agreement, Attempts, Refunds, Settled } from "./evidence.tsx";
import { PaymentMark } from "./marks.tsx";
import { useBuyerName, useMoney, useNames } from "./names.ts";
import { OrderPayments } from "./order-payments.tsx";
import { words as ofPayment } from "./payment-words.ts";
import { Refund } from "./refund.tsx";
import { Story } from "./story.tsx";
import { words } from "./words.ts";

/** Money that was asked for a moment ago has an answer soon. */
function checkAfter({ refunds }: Payment) {
  if (refunds.some(({ state }) => state === "asked")) return 2000;
  return refunds.some(({ state }) => state === "processing") ? 10000 : false;
}

/** Leads back to the list as somebody left it. */
function useBack() {
  const { payments } = usePageNames();
  return {
    label: payments,
    link: <Link to="/payments" {...backToList("money.payments")} />,
  };
}

export function PaymentPage() {
  const names = usePageNames();
  const back = useBack();
  const { id } = getRouteApi("/studio/payments/$id").useParams();
  const { payments } = useSite();
  const query = useQuery({
    ...ask("money.payment", { id }),
    enabled: payments,
    refetchInterval: ({ state }) => state.data && checkAfter(state.data),
  });
  if (!payments) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OnePayment key={id} payment={query.data} readAt={query.dataUpdatedAt} />;
  return (
    <Page title={names.payments} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

interface OnePaymentProps {
  payment: Payment;
  readAt: number;
}

function OnePayment({ payment, readAt }: OnePaymentProps) {
  const { id, title, amount, buyer, at, link, left } = payment;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const money = useMoney();
  const name = useBuyerName()(buyer);
  const back = useBack();
  const [isRefunding, setIsRefunding] = useState(false);
  // Something may have gone back since then, so the next refund waits until the page knows.
  const [closedAt, setClosedAt] = useState(0);
  const can = useCan();
  const canGoBack = !payment.sharesOrder && can("payments.refund") && left.$money[0] > 0;
  const historyText = useWords(historyWords);
  const mayOpen = useMayOpen();
  const seesOrder = payment.order !== null && can("orders.read") && mayOpen("/orders/$order");
  const order = useQuery({
    ...ask("orders.get", { order: payment.order ?? "" }),
    enabled: seesOrder,
    refetchInterval: ({ state }) =>
      state.data?.funding?.goingBack.$money[0] || state.data?.funding?.checking.$money[0]
        ? 10000
        : false,
  });
  const isOld = readAt < closedAt;
  const byHand = useByHand(payment, () => setClosedAt(Date.now()));
  const history = useHistoryOf({ kind: "payment", collection: null, id, name: title });
  return (
    <Page
      title={title}
      back={back}
      state={<PaymentMark payment={payment} />}
      facts={`${money(amount)}, ${name}, ${momentInside(at)}`}
      actions={[
        ...byHand.record.map((action) => ({ ...action, isDisabled: isOld })),
        ...(canGoBack
          ? [
              {
                label: text.refund,
                icon: <Undo2 aria-hidden />,
                isDisabled: isOld,
                onAction: () => setIsRefunding(true),
              },
            ]
          : []),
      ]}
      more={[byHand.more.map((action) => ({ ...action, isDisabled: isOld })), history]}
      aside={
        <>
          <Section title={text.details}>
            <Details
              payment={payment}
              person={seesOrder ? (order.data?.personId ?? null) : payment.accountId}
            />
          </Section>
          <Agreement payment={payment} />
          <Invoices payment={payment} />
          {payment.paidAt !== null &&
            payment.provider &&
            !payment.isTest &&
            payment.standing !== "mistaken" &&
            !payment.settled.length && (
              <Section title={historyText.bank}>
                <p>{historyText.unreported}</p>
              </Section>
            )}
        </>
      }
    >
      <OwnAlerts alerts={payment.alerts} payment={payment} />
      {payment.isTest && <Notice>{text.testWhy}</Notice>}
      {payment.isUnsure ? (
        <Unsure payment={payment} />
      ) : (
        link && <SendBill payment={payment} link={link} />
      )}
      {seesOrder ? (
        <Loaded from={order}>
          {(one) =>
            one.funding && <OrderPayments order={one} funding={one.funding} selected={id} />
          }
        </Loaded>
      ) : (
        <Sums payment={payment} />
      )}
      <Refunds refunds={payment.refunds} />
      <Settled settled={payment.settled} />
      <Attempts attempts={payment.attempts} />
      <Story story={payment.story} about={{ kind: "payment", collection: null, id: payment.id }} />
      {byHand.dialog}
      {isRefunding && (
        <Refund
          payment={payment}
          onClose={() => {
            setIsRefunding(false);
            setClosedAt(Date.now());
          }}
        />
      )}
    </Page>
  );
}

/** What was paid, what of it went back and what is left. Money that didn't arrive has no sums. */
function Sums({ payment }: { payment: Payment }) {
  const text = useWords(ofPayment);
  const money = useMoney();
  const { amount, refunded, confirmed, goingBack, disputed, settled, paidAt } = payment;
  const progress = useWords(progressWords);
  if (paidAt === null || payment.standing === "mistaken") return null;
  // One payment can arrive in several payouts, and those can be in several currencies.
  const fees = Array.from(
    Map.groupBy(
      settled.map(({ fee }) => math.fromWire(fee)),
      ({ currency }) => currency,
    ),
    ([currency, some]) => math.sumOfMoney(currency, some),
  ).filter(({ units }) => units > 0);
  return (
    <Figures>
      <Figure label={text.paid} value={money(amount)} />
      {confirmed.$money[0] > 0 && <Figure label={text.refunded} value={money(confirmed)} />}
      {goingBack.$money[0] > 0 && <Figure label={progress.pending} value={money(goingBack)} />}
      {disputed.$money[0] > 0 && <Figure label={progress.disputed} value={money(disputed)} />}
      {refunded && <Figure label={text.kept} value={money(payment.retained)} />}
      {fees.length > 0 && (
        <Figure label={text.fees} value={fees.map((fee) => money(fee.wire)).join(" + ")} />
      )}
    </Figures>
  );
}

/** Nobody may pay again before the provider has said what became of this. */
function Unsure({ payment: { id, attempts } }: { payment: Payment }) {
  const text = useWords(ofPayment);
  const { momentInside } = useFormat();
  const client = useQueryClient();
  const canLook = useCan()("payments.record");
  const last = attempts.findLast(({ silentSince }) => silentSince !== null);
  return (
    <Notice
      tone="waiting"
      title={text.unsure}
      actions={
        canLook
          ? [
              {
                label: text.lookAgain,
                onAction: async () => {
                  await api.call("money.look_again", { payment: id });
                  await refreshShopAndMoney(client);
                  toast.success(text.looked);
                },
              },
            ]
          : []
      }
    >
      {last?.silentSince &&
        last.looksAt &&
        text.unsureWhy(
          last.provider ?? text.theProvider,
          momentInside(last.silentSince),
          momentInside(last.looksAt),
        )}
    </Notice>
  );
}

/** An order has one invoice, however it is paid. */
function Invoices({ payment: { id, order, story } }: { payment: Payment }) {
  const { title } = useWords(ofInvoices);
  const invoices = useInvoicesOf({
    ...(order === null
      ? ({ source: "payments", sourceId: id } as const)
      : ({ source: "shop", sourceId: order } as const)),
    at: Math.max(...story.map(({ at }) => at)),
  });
  if (!invoices.length) return null;
  return (
    <Section title={title}>
      <InvoiceLinks invoices={invoices} label={title} />
    </Section>
  );
}

/** The link for somebody who hasn't paid yet, and an email with it. */
function SendBill({ payment, link }: { payment: Payment; link: string }) {
  const text = useWords(words);
  const { texts } = useUi();
  const money = useMoney();
  const { title, amount, buyer } = payment;
  const body = text.mail(money(amount), title, link);
  const mail = `subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  return (
    <NextStep
      title={text.bill}
      action={{
        label: text.copyLink,
        icon: <Copy aria-hidden />,
        onAction: async () => {
          await navigator.clipboard.writeText(link);
          toast.success(texts.copied);
        },
      }}
    >
      <p>{text.billWhy}</p>
      {buyer.email && (
        <div className="mt-2">
          <Button
            label={text.writeEmail}
            icon={<Mail aria-hidden />}
            link={<Anchor href={`mailto:${encodeURIComponent(buyer.email)}?${mail}`} />}
          />
        </div>
      )}
    </NextStep>
  );
}

function Details({ payment, person }: { payment: Payment; person: string | null }) {
  const text = useWords(words);
  const ofByHand = useWords(byHandWords);
  const { language } = useUi();
  const money = useMoney();
  const ofPeriod = useWords(ofPayment);
  const { locale, timeZone, today } = useClock();
  const dayOfTime = (time: number) => dayText(dayOf(time, timeZone), locale, today);
  const { creates, subscription, credit, period } = payment;
  const { titles, opened } = useNames(
    [...(payment.for ? [payment.for] : []), ...creates],
    payment.opens,
  );
  return (
    <Facts
      items={[
        [text.who, <Buyer key="buyer" buyer={payment.buyer} accountId={person} />],
        [ofByHand.due, payment.dueOn && dayText(payment.dueOn, locale, today)],
        [text.what, payment.for && <Records records={[payment.for]} titles={titles} />],
        [text.created, creates.length > 0 && <Records records={creates} titles={titles} />],
        [text.opens, opened.length > 0 && new Intl.ListFormat(language).format(opened)],
        [
          text.part,
          subscription !== null && (
            <TextLink link={<Link to="/payments/memberships/$id" params={{ id: subscription }} />}>
              {payment.title}
            </TextLink>
          ),
        ],
        [
          ofPeriod.period,
          period && ofPeriod.fromTo(dayOfTime(period.from), dayOfTime(period.until)),
        ],
        [text.credit, credit.$money[0] > 0 && money(credit)],
        ...Object.entries(payment.metadata).map(
          ([key, value]) => [labelOf(key, {}), value] as const,
        ),
        [ofByHand.paidWith, payment.byHand && ofByHand.ways[payment.byHand]],
        [
          ofByHand.instead,
          payment.instead !== null && (
            <TextLink link={<Link to="/payments/$id" params={{ id: payment.instead }} />}>
              {ofByHand.seeInstead}
            </TextLink>
          ),
        ],
      ]}
    />
  );
}

const Records = ({ records, titles }: { records: Payment["creates"]; titles: Titles }) => (
  <span className="flex flex-wrap gap-x-4 gap-y-1">
    {records.map(({ collection, id }) => (
      <Reference key={id} collection={collection} id={id} titles={titles} />
    ))}
  </span>
);
