import { StaffRefusal } from "@repo/staff-client";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Mail, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Mark, type Tone } from "../components/mark.tsx";
import { Loading, LoadFailed, Notice } from "../components/states.tsx";
import { nameOf, titleIn } from "../fields/describe.ts";
import { linkClass, Reference } from "../fields/show.tsx";
import { formatMoment } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "../invoices/words.ts";
import { Detail, Details } from "../layout/details.tsx";
import { Page, Section } from "../layout/page.tsx";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { ByHand } from "./by-hand/actions.tsx";
import { words as byHandWords } from "./by-hand/words.ts";
import type { Payment } from "./data.ts";
import { PaymentMark } from "./marks.tsx";
import { Refund } from "./refund.tsx";
import { Story } from "./story.tsx";
import { useBuyerName, useMoney, useNames } from "./words.ts";

const route = getRouteApi("/studio/payments/$id");

/** Money that was asked for a moment ago has an answer soon. */
const isMoving = ({ refunds }: Payment) => refunds.some(({ state }) => state === "asked");

export function PaymentPage() {
  const { t } = useTranslation();
  const { id } = route.useParams();
  const { payments } = useSite();
  const query = useQuery({
    ...ask("money.payment", { id }),
    enabled: payments,
    refetchInterval: ({ state }) => (state.data && isMoving(state.data) ? 2_000 : false),
  });
  if (!payments) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OnePayment key={id} payment={query.data} />;
  return (
    <Page title={t("menu.payments")} back={{ to: { to: "/payments" }, label: t("menu.payments") }}>
      {query.error ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </Page>
  );
}

function OnePayment({ payment }: { payment: Payment }) {
  const { t } = useTranslation();
  const clock = useClock();
  const money = useMoney();
  const name = useBuyerName()(payment.buyer);
  const [isRefunding, setIsRefunding] = useState(false);
  const canGoBack = useCan()("payments.refund") && payment.left.$money[0] > 0;
  return (
    <Page
      title={payment.title}
      back={{ to: { to: "/payments" }, label: t("menu.payments") }}
      note={`${money(payment.amount)}, ${name}, ${formatMoment(payment.at, clock)}`}
    >
      <OwnAlerts alerts={payment.alerts} payment={payment} />
      {payment.isTest && (
        <div className="mb-6">
          <Notice>{t("payments.testHelp")}</Notice>
        </div>
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        {(canGoBack || payment.link || payment.byHand) && (
          <aside
            aria-label={t("actions.title")}
            className="grid gap-3 lg:sticky lg:top-8 lg:order-2"
          >
            {payment.link && <SendBill payment={payment} link={payment.link} />}
            <ByHand payment={payment} />
            {canGoBack && (
              <Button icon={<Undo2 aria-hidden />} onClick={() => setIsRefunding(true)}>
                {t("refund.action")}
              </Button>
            )}
          </aside>
        )}
        <div className="max-w-[52rem] min-w-0">
          <PaymentDetails payment={payment} />
          <div className="mt-10">
            <Refunds refunds={payment.refunds} />
            <Story story={payment.story} />
          </div>
        </div>
      </div>
      {isRefunding && <Refund payment={payment} onClose={() => setIsRefunding(false)} />}
    </Page>
  );
}

/** The link for somebody who hasn't paid yet, and an email with it. */
function SendBill({ payment, link }: { payment: Payment; link: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  const { title, amount, buyer } = payment;
  const body = t("payments.mail", { amount: money(amount), title, link });
  return (
    <>
      <CopyButton text={link} label={t("payments.copyLink")} />
      {buyer.email && (
        <a
          href={`mailto:${encodeURIComponent(buyer.email)}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`}
          className={buttonClass()}
        >
          <Mail aria-hidden />
          {t("payments.writeEmail")}
        </a>
      )}
      <p className="text-muted-foreground text-sm text-pretty">{t("payments.bill")}</p>
    </>
  );
}

const aMinute = 60_000;

/** The invoice of a payment, and its credit notes. One comes a moment after the money goes back. */
function Invoices({ payment: { id, refunds } }: { payment: Payment }) {
  const { title } = useWords(words);
  const { invoices } = useSite();
  const now = useNow();
  const { data } = useQuery({
    ...ask("invoices.about", { source: "payments", sourceId: id }),
    enabled: invoices,
    refetchInterval: refunds.some(({ at }) => now - at < aMinute) ? 2_000 : false,
  });
  if (!data?.length) return null;
  return (
    <Detail label={title}>
      {data.map(({ id: document, number }) => (
        <Link
          key={document}
          to="/payments/invoices/$id"
          params={{ id: document }}
          className={`${linkClass} block w-fit`}
        >
          {number}
        </Link>
      ))}
    </Detail>
  );
}

function PaymentDetails({ payment }: { payment: Payment }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { name, email } = payment.buyer;
  const nameOfBuyer = useBuyerName()(payment.buyer);
  const records = [...(payment.for ? [payment.for] : []), ...payment.creates];
  const { titles, opened } = useNames(records, payment.opens);
  const person = name || email;
  const byHand = useWords(byHandWords);
  const hasCredit = payment.credit.$money[0] > 0;
  return (
    <Details>
      <Detail label={t("payments.state")}>
        <PaymentMark payment={payment} />
      </Detail>
      <Detail label={t("payments.who")}>
        {payment.accountId === null ? (
          <span className="wrap-anywhere">{nameOfBuyer}</span>
        ) : (
          <Link to="/people/$id" params={{ id: payment.accountId }} className={linkClass}>
            {nameOfBuyer}
          </Link>
        )}
        {name && email && (
          <span className="text-muted-foreground block wrap-anywhere">{email}</span>
        )}
        {person && (
          <Link
            to="/payments"
            search={{ q: email ?? person }}
            className="text-muted-foreground hover:text-ink block text-sm underline underline-offset-4"
          >
            {t("payments.allOf", { name: person })}
          </Link>
        )}
      </Detail>
      {payment.for && (
        <Detail label={t("payments.what")}>
          <Records records={[payment.for]} titles={titles} />
        </Detail>
      )}
      <Invoices payment={payment} />
      {payment.order !== null && (
        <Detail label={t("orders.order")}>
          <Link to="/shop/orders/$id" params={{ id: payment.order }} className={linkClass}>
            {t("orders.see")}
          </Link>
        </Detail>
      )}
      {payment.creates.length > 0 && (
        <Detail label={t("payments.created")}>
          <Records records={payment.creates} titles={titles} />
        </Detail>
      )}
      {opened.length > 0 && (
        <Detail label={t("payments.opens")}>
          {new Intl.ListFormat(i18n.language).format(opened)}
        </Detail>
      )}
      {payment.subscription && (
        <Detail label={t("payments.part")}>
          <Link
            to="/payments/memberships/$id"
            params={{ id: payment.subscription }}
            className={linkClass}
          >
            {payment.title}
          </Link>
        </Detail>
      )}
      {hasCredit && <Detail label={t("payments.credit")}>{money(payment.credit)}</Detail>}
      {payment.refunded && <Detail label={t("payments.left")}>{money(payment.left)}</Detail>}
      {Object.entries(payment.metadata).map(([key, value]) => (
        <Detail key={key} label={nameOf(key, {})}>
          <span className="wrap-anywhere">{value}</span>
        </Detail>
      ))}
      {payment.instead && (
        <Detail label={byHand.instead}>
          <Link to="/payments/$id" params={{ id: payment.instead }} className={linkClass}>
            {byHand.seeInstead}
          </Link>
        </Detail>
      )}
      {payment.byHand && <Detail label={byHand.paidWith}>{byHand.ways[payment.byHand]}</Detail>}
      {payment.provider && payment.reference && (
        <Detail label={t("payments.reference", { provider: payment.provider })}>
          <span className="wrap-anywhere select-all">{payment.reference}</span>
        </Detail>
      )}
    </Details>
  );
}

const Records = ({
  records,
  titles,
}: {
  records: Payment["creates"];
  titles: Parameters<typeof titleIn>[0];
}) => (
  <span className="flex flex-wrap gap-x-4 gap-y-1">
    {records.map(({ collection, id }) => (
      <Reference key={id} collection={collection} id={id} title={titleIn(titles, collection, id)} />
    ))}
  </span>
);

const refundTones: Record<Payment["refunds"][number]["state"], Tone> = {
  asked: "waiting",
  processing: "waiting",
  done: "good",
  failed: "bad",
  by_hand: "attention",
  won: "good",
};

function Refunds({ refunds }: Pick<Payment, "refunds">) {
  const { t } = useTranslation();
  const clock = useClock();
  const money = useMoney();
  if (!refunds.length) return null;
  return (
    <Section title={t("payments.refunds")}>
      <ul className="divide-line border-line divide-y border-y">
        {refunds.map(({ id, amount, state, why, at }) => (
          <li key={id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-2 py-3">
            <span className="font-medium">{money(amount)}</span>
            <span className="text-muted-foreground">
              <Mark tone={refundTones[state]}>{t(`payments.refundState.${state}`)}</Mark>
            </span>
            <span className="min-w-0 flex-1 basis-48 text-pretty">{why}</span>
            <span className="text-muted-foreground text-sm">{formatMoment(at, clock)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
