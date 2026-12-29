import { CopyButton, Section, TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { Anchor } from "../../components/anchor.tsx";
import { useWords } from "../../i18n/words.ts";
import { InvoiceLinks, useInvoicesOf } from "../../invoices/of-payment.tsx";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { Sums } from "./items.tsx";
import { linkToOrdersOf } from "./of-person.tsx";
import { progressWords } from "./progress-words.ts";
import { words } from "./words.ts";

export function useBuyerAccess({ buyer, status }: Order) {
  const can = useCan();
  const contacts = can("orders.edit") || can("people.read");
  return { contacts, erased: contacts && !buyer.email && status !== "started" };
}

interface BesideProps {
  order: Order;
  latest: number;
  contacts: boolean;
  erased: boolean;
}

export function Beside({ order, latest, contacts, erased }: BesideProps) {
  const progress = useWords(progressWords);
  const text = useWords(words);
  return (
    <>
      {erased ? (
        <Section title={text.buyer}>{text.erased}</Section>
      ) : (
        contacts && <Buyer order={order} />
      )}
      {!erased && <Destination order={order} />}
      {order.funding && (
        <Section title={progress.summary}>
          <Sums order={order} />
        </Section>
      )}
      {order.payBy === "cash" && order.due?.$money && <AtDoor order={order} />}
      {order.funding && <Invoices order={order} latest={latest} />}
    </>
  );
}

function Destination({
  order: { address, delivery, phone, status, deliveryLocation, deliveryHelp },
}: {
  order: Order;
}) {
  const text = useWords(words);
  if (status === "to_collect" || status === "ready" || status === "collected")
    return (
      <Section title={text.collects}>
        <strong>{deliveryLocation?.name ?? delivery}</strong>
        {(deliveryHelp || deliveryLocation?.instructions) && (
          <p className="whitespace-pre-line">{deliveryHelp || deliveryLocation?.instructions}</p>
        )}
      </Section>
    );
  if (!address) return <Section title={text.delivery}>{delivery}</Section>;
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

/** An order that is paid at the door has its invoice too. */
function Invoices({ order: { id }, latest }: Pick<BesideProps, "order" | "latest">) {
  const text = useWords(words);
  const invoices = useInvoicesOf({
    source: "shop",
    sourceId: id,
    at: latest,
  });
  if (!invoices.length) return null;
  return (
    <Section title={text.invoices}>
      <InvoiceLinks invoices={invoices} label={text.invoices} />
    </Section>
  );
}
