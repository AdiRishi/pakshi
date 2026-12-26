import { labelOf } from "@repo/definition";
import { dayText } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Facts,
  Loaded,
  Mark,
  NextStep,
  Notice,
  Section,
  TextLink,
  toast,
  useFormat,
  useUi,
  type Tone,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Copy, Mail, Undo2 } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { ask } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { type Titles } from "../fields/describe.ts";
import { Reference } from "../fields/show.tsx";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { words as ofInvoices } from "../invoices/words.ts";
import { wayOf } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { Buyer } from "./buyer.tsx";
import { useByHand } from "./by-hand/use-by-hand.tsx";
import { words as byHandWords } from "./by-hand/words.ts";
import type { Payment } from "./data.ts";
import { PaymentMark } from "./marks.tsx";
import { useBuyerName, useMoney, useNames } from "./names.ts";
import { Refund } from "./refund.tsx";
import { Story } from "./story.tsx";
import { words } from "./words.ts";

/** Money that was asked for a moment ago has an answer soon. */
const isMoving = ({ refunds }: Payment) => refunds.some(({ state }) => state === "asked");

/** Leads back to the list as somebody left it. */
function useBack() {
  const { payments } = usePageNames();
  return {
    label: payments,
    link: <Link to="/payments" search={wayOf("money.payments")?.address ?? {}} />,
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
    refetchInterval: ({ state }) => (state.data && isMoving(state.data) ? 2_000 : false),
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
  const canGoBack = useCan()("payments.refund") && left.$money[0] > 0;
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
        <Section title={text.details}>
          <Details payment={payment} />
        </Section>
      }
    >
      <OwnAlerts alerts={payment.alerts} payment={payment} />
      {payment.isTest && <Notice>{text.testWhy}</Notice>}
      {link && <SendBill payment={payment} link={link} />}
      <Refunds refunds={payment.refunds} />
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

const aMinute = 60_000;

/** The invoice of a payment, and its credit notes. Each comes a moment after the money does. */
function useInvoices({ id, story }: Payment) {
  const { invoices } = useSite();
  const now = useNow();
  const { data = [] } = useQuery({
    ...ask("invoices.about", { source: "payments", sourceId: id }),
    enabled: invoices,
    refetchInterval: story.some(({ at }) => now - at < aMinute) ? 2_000 : false,
  });
  return data;
}

function Details({ payment }: { payment: Payment }) {
  const text = useWords(words);
  const { title: invoicesTitle } = useWords(ofInvoices);
  const ofByHand = useWords(byHandWords);
  const invoices = useInvoices(payment);
  const { language } = useUi();
  const { locale } = useClock();
  const money = useMoney();
  const { creates, order, subscription, credit, provider, reference } = payment;
  const { titles, opened } = useNames(
    [...(payment.for ? [payment.for] : []), ...creates],
    payment.opens,
  );
  return (
    <Facts
      items={[
        [text.who, <Buyer key="buyer" {...payment} />],
        [ofByHand.due, payment.dueOn && dayText(payment.dueOn, locale)],
        [text.what, payment.for && <Records records={[payment.for]} titles={titles} />],
        [
          invoicesTitle,
          invoices.length > 0 && (
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              {invoices.map(({ id, number }) => (
                <TextLink key={id} link={<Link to="/payments/invoices/$id" params={{ id }} />}>
                  {number}
                </TextLink>
              ))}
            </span>
          ),
        ],
        [
          text.order,
          order !== null && (
            <TextLink link={<Link to="/shop/orders/$id" params={{ id: order }} />}>
              {text.seeOrder}
            </TextLink>
          ),
        ],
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
        [text.credit, credit.$money[0] > 0 && money(credit)],
        [text.left, payment.refunded && money(payment.left)],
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
        [
          text.reference(provider ?? ""),
          provider && reference && <span className="select-all">{reference}</span>,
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

const refundTones: Record<Payment["refunds"][number]["state"], Tone> = {
  asked: "neutral",
  processing: "neutral",
  done: "good",
  failed: "bad",
  by_hand: "waiting",
  won: "good",
};

function Refunds({ refunds }: Pick<Payment, "refunds">) {
  const text = useWords(words);
  const { moment } = useFormat();
  const money = useMoney();
  if (!refunds.length) return null;
  return (
    <Section title={text.refunds}>
      <ul aria-label={text.refunds} className="border-border divide-border divide-y border-y">
        {refunds.map(({ id, amount, state, why, at }) => (
          <li key={id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
            <span className="font-semibold">{money(amount)}</span>
            <Mark tone={refundTones[state]}>{text.refundState[state]}</Mark>
            <span className="min-w-0 flex-1 basis-48 text-pretty">{why}</span>
            <span className="text-muted-foreground">{moment(at)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
