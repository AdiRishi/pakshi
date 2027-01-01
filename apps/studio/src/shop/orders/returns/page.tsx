import { LinkList, Loaded, Notice, Section, type LinkRow } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { CreditCard, PackageX, Truck, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";

import { ask } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import { Page } from "../../../shell/page.tsx";
import type { Order } from "../../data.ts";
import { useThings } from "../../things.ts";
import { useOrderDecision } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { words as orderWords } from "../words.ts";
import { Exchange, Replacement } from "./exchange.tsx";
import { Returns } from "./history.tsx";
import { Inspect } from "./inspect.tsx";
import { toInspect, useOptions, useReceiptName } from "./options.ts";
import { Amount, Goodwill, ReviewRefund } from "./refund.tsx";
import { Requests, NewRequest } from "./requests.tsx";
import { Stock } from "./stock.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/orders/$order/returns");

export function ReturnsPage() {
  const { order } = route.useParams();
  const text = useWords(words);
  const query = useQuery(ask("orders.get", { order }));
  if (!query.data)
    return (
      <Page title={text.start}>
        <Loaded from={query}>{() => null}</Loaded>
      </Page>
    );
  return <Workflow key={query.data.id} order={query.data} />;
}

function Workflow({ order: now }: { order: Order }) {
  const { step, inspection, parcel, request } = route.useSearch();
  const here = [step, inspection, parcel, request].join(" ");
  /**
   * The order as it was when staff decided something here that got no answer. Their change may be in the
   * order by now, and then this step would be gone before they can ask what became of it.
   */
  const [held, setHeld] = useState<{ readonly at: string; readonly order: Order }>();
  const order = held?.at === here ? held.order : now;
  const hold = (isUnanswered: boolean) => setHeld(isUnanswered ? { at: here, order } : undefined);
  const inspecting = useOrderDecision(order.id, hold);
  const refunding = useOrderDecision(order.id, hold);
  const exchanging = useOrderDecision(order.id, hold);
  const replacing = useOrderDecision(order.id, hold);
  const text = useWords(words);
  const labels = useWords(orderWords);
  const options = useOptions(order);
  const receiptName = useReceiptName(order);
  const describe = useThings();
  const money = useMoney();
  const entry = options.refund ? text.start : text.goods;
  const params = { order: nameOf(order) };
  const back = <Link to="/orders/$order" params={params} />;
  const start = <Link to="/orders/$order/returns" params={params} />;
  const title = labels.order(params.order);
  const names = {
    buyer: text.inspect,
    carrier: text.undelivered,
    lost: text.replacement,
    replace: text.replacement,
    goodwill: text.goodwill,
    refund: text.refund,
    exchange: text.exchange,
  };
  const saved = options.pending.find((one) => one.id === inspection);
  const { funding, returnRequests } = order;
  useEffect(() => {
    const heading = document.querySelector("main h1");
    if (heading instanceof HTMLElement) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [step, parcel, inspection, request]);

  function content() {
    if (!step) {
      const rows: LinkRow[] = [];
      for (const [kind, Icon] of [
        ["buyer", Undo2],
        ["carrier", Truck],
        ["lost", PackageX],
      ] as const) {
        if (options[kind].length)
          rows.push({
            id: kind,
            label: text[kind],
            lead: <Icon aria-hidden />,
            detail: text[`${kind}Help`],
            link: <Link to="/orders/$order/returns" params={params} search={{ step: kind }} />,
          });
      }
      if (options.goodwill.length)
        rows.push({
          id: "goodwill",
          label: text.goodwill,
          lead: <CreditCard aria-hidden />,
          detail: funding?.credit.$money[0]
            ? text.creditAvailable(money(funding.credit))
            : text.unchanged,
          link: <Link to="/orders/$order/returns" params={params} search={{ step: "goodwill" }} />,
        });
      return (
        <>
          <Requests order={order} />
          <Returns order={order} pendingOnly />
          {returnRequests &&
            returnRequests.offers.map((offer) => (
              <NewRequest key={offer.parcel} order={order} choices={returnRequests} offer={offer} />
            ))}
          {rows.length ? (
            <Section title={text.what}>
              <LinkList rows={rows} label={text.what} />
            </Section>
          ) : (
            !options.available && <Notice>{text.changed}</Notice>
          )}
        </>
      );
    }
    if (step === "buyer" && request) {
      const row = order.returnRequests?.requests.find(
        (one) => one.id === request && one.state === "approved",
      );
      const sent = order.parcels.find((one) => one.number === row?.parcel);
      if (!sent || !row) return <Notice tone="waiting">{text.changed}</Notice>;
      const things = sent.things.map((item) => ({
        ...item,
        returnable: row.things.find((one) => one.line === item.line)?.outstanding ?? 0,
      }));
      return (
        <Inspect
          key={request}
          order={order}
          parcel={{ ...sent, things }}
          from="buyer"
          request={request}
          deciding={inspecting}
        />
      );
    }
    if (step === "goodwill" && options.goodwill.length && funding)
      return (
        <Goodwill
          order={order}
          payments={options.goodwill}
          funding={funding}
          deciding={refunding}
        />
      );
    if (step === "refund" && saved && options.canRefund(saved.from) && funding)
      return (
        <ReviewRefund
          order={order}
          funding={funding}
          intent={{ kind: "return", inspection: saved.id }}
          deciding={refunding}
        />
      );
    if (step === "exchange" && saved && options.canExchange(saved.from) && funding)
      return <Exchange order={order} inspection={saved} funding={funding} deciding={exchanging} />;
    if (step === "carrier" || step === "buyer" || step === "lost" || step === "replace") {
      const choices = options[step === "replace" ? "carrier" : step];
      if (parcel === undefined && choices.length > 1)
        return (
          <Section title={text.choose}>
            <LinkList
              label={text.choose}
              rows={choices.map((choice) => ({
                id: choice.id,
                label: text.parcel(choice.number),
                end: choice.tracking,
                detail: describe(
                  toInspect(order, choice, step === "buyer").map(({ line, quantity }) => ({
                    ...line,
                    quantity,
                  })),
                ),
                link: (
                  <Link
                    to="/orders/$order/returns"
                    params={params}
                    search={{ step, parcel: choice.number }}
                  />
                ),
              }))}
            />
          </Section>
        );
      const selected =
        parcel === undefined ? choices[0] : choices.find((item) => item.number === parcel);
      if (selected) {
        if (
          (step === "lost" ||
            (step === "replace" && selected.state === "back" && !selected.isUnseen)) &&
          options.replace &&
          order.address
        )
          return (
            <Replacement
              key={selected.id}
              order={order}
              parcel={selected}
              address={order.address}
              deciding={replacing}
            />
          );
        if (step === "carrier" || step === "buyer")
          return (
            <Inspect
              key={`${step}:${selected.id}`}
              order={order}
              parcel={selected}
              from={step}
              deciding={inspecting}
            />
          );
      }
    }
    return <Notice tone="waiting">{text.changed}</Notice>;
  }
  const receipts = funding?.payments.filter(({ state }) => state === "paid");
  const aside = saved ? (
    <Stock order={order} inspection={saved} />
  ) : receipts?.length && step !== "goodwill" ? (
    <Section title={text.original}>
      {receipts.map((one) => (
        <Amount key={one.id} name={receiptName(one)}>
          {money(one.amount)}
        </Amount>
      ))}
    </Section>
  ) : undefined;
  return (
    <Page
      title={step ? names[step] : entry}
      back={step ? { label: entry, link: start } : { label: title, link: back }}
      facts={[title, order.buyer.name].filter(Boolean).join(" · ")}
      aside={aside}
    >
      {content()}
    </Page>
  );
}
