import { CopyButton, Facts, Section, TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { Anchor } from "../../components/anchor.tsx";
import { useWords } from "../../i18n/words.ts";
import { InvoiceLinks, useInvoicesOf } from "../../invoices/of-payment.tsx";
import type { Payment } from "../../money/data.ts";
import { PaymentMark } from "../../money/marks.tsx";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { linkToOrdersOf } from "./of-person.tsx";
import { revisionWords } from "./revision-words.ts";
import { words } from "./words.ts";

export function useBuyerAccess({ buyer, status }: Order) {
  const can = useCan();
  const contacts = can("orders.edit") || can("people.read");
  return { contacts, erased: contacts && !buyer.email && status !== "started" };
}

const Erased = () => {
  const text = useWords(words);
  return <Section title={text.buyer}>{text.erased}</Section>;
};

/** What people look up: where it goes, whose it is, and how it was paid. */
export const Beside = ({ order, payment }: { order: Order; payment: Payment | undefined }) => {
  const { contacts, erased } = useBuyerAccess(order);
  return (
    <>
      {contacts && !erased && <Destination order={order} />}
      {erased ? <Erased /> : contacts && <Buyer order={order} />}
      {order.payBy === "cash" && <AtDoor order={order} />}
      {payment && <Paid order={order} payment={payment} />}
      <Invoices order={order} payment={payment} />
    </>
  );
};

function Destination({ order: { address, delivery, phone } }: { order: Order }) {
  const text = useWords(words);
  if (!address) return <Section title={text.collects}>{delivery}</Section>;
  const lines = address.lines;
  return (
    <Section title={text.deliverTo}>
      <div className="flex items-start justify-between gap-2">
        <address className="not-italic select-all">
          {lines.map((line, index) => (
            <span key={index} className="block wrap-anywhere">
              {line}
            </span>
          ))}
        </address>
        <CopyButton text={[...lines, phone].filter(Boolean).join("\n")} label={text.copyAddress} />
      </div>
      <p className="text-muted-foreground">{delivery}</p>
    </Section>
  );
}

export function Buyer({ order: { buyer, phone, personId } }: { order: Order }) {
  const text = useWords(words);
  const seesPeople = useCan()("people.read");
  const { name, email } = buyer;
  const person = seesPeople && personId !== null && { id: personId, name: name || email };
  return (
    <Section title={text.buyer}>
      <div className="grid justify-items-start gap-1">
        {person ? (
          <TextLink link={<Link to="/people/$id" params={{ id: person.id }} />}>
            {person.name}
          </TextLink>
        ) : (
          name
        )}
        {phone && (
          <TextLink link={<Anchor href={`tel:${phone}`} />}>
            <bdi dir="ltr">{phone}</bdi>
          </TextLink>
        )}
        <TextLink link={<Anchor href={`mailto:${email}`} />}>{email}</TextLink>
        <TextLink
          link={
            person ? (
              linkToOrdersOf(person)
            ) : (
              <Link to="/orders" search={{ list: "all", q: email }} />
            )
          }
        >
          {text.allOf(name || email)}
        </TextLink>
      </div>
    </Section>
  );
}

/** What the couriers still have to bring. */
function AtDoor({ order: { due } }: { order: Order }) {
  const text = useWords(words);
  const money = useMoney();
  if (!due) return null;
  const isAllThere = due.$money?.[0] === 0;
  return (
    <Section title={text.cash}>
      {isAllThere ? text.cashIsThere : <strong>{text.cashIsDue(money(due))}</strong>}
    </Section>
  );
}

function Paid({ order, payment }: { order: Order; payment: Payment }) {
  const text = useWords(words);
  const money = useMoney();
  const change = useWords(revisionWords);
  const credit = order.funding?.credit;
  return (
    <Section title={text.payment}>
      <Facts
        items={[
          [text.state, <PaymentMark key="state" payment={payment} />],
          [change.credit, credit && credit.$money[0] > 0 && money(credit)],
          [order.isBack ? text.refunded : text.goesBack, order.refunded && money(order.refunded)],
        ]}
      />
      <p>
        <TextLink link={<Link to="/payments/$id" params={{ id: payment.id }} />}>
          {text.seePayment}
        </TextLink>
      </p>
    </Section>
  );
}

/** An order that is paid at the door has its invoice too. */
function Invoices({ order: { id, at }, payment }: Parameters<typeof Beside>[0]) {
  const text = useWords(words);
  const invoices = useInvoicesOf({
    source: "shop",
    sourceId: id,
    at: Math.max(at, ...(payment?.story ?? []).map((one) => one.at)),
  });
  if (!invoices.length) return null;
  return (
    <Section title={text.invoices}>
      <InvoiceLinks invoices={invoices} label={text.invoices} />
    </Section>
  );
}
