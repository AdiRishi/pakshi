import { LinkList, Loaded, Notice, Section, type LinkRow } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { CreditCard, PackageX, Truck, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { ask } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import { useCan } from "../../../shell/me.ts";
import { Page } from "../../../shell/page.tsx";
import type { Order } from "../../data.ts";
import { useThings } from "../../things.ts";
import { type Place, useOrderDecisions } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { words as orderWords } from "../words.ts";
import { Exchange, Replacement, type Replaced, type Selection } from "./exchange.tsx";
import { Returns } from "./history.tsx";
import { Inspect, type Inspected } from "./inspect.tsx";
import { optionsOf, toInspect, useReceiptName } from "./options.ts";
import { Amount, type Approved, Goodwill, ReviewRefund } from "./refund.tsx";
import { Requests, NewRequest } from "./requests.tsx";
import { Stock } from "./stock.tsx";
import { parcelsToChoose, targetAt } from "./target.ts";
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
  const asked = route.useSearch();
  const { step, inspection, parcel, request } = asked;
  const can = useCan();
  const shown = useRef<Place>(undefined);
  const inspecting = useOrderDecisions<Inspected>(now.id, shown);
  const refunding = useOrderDecisions<Approved>(now.id, shown);
  const exchanging = useOrderDecisions<Selection>(now.id, shown);
  const replacing = useOrderDecisions<Replaced>(now.id, shown);
  const decisions = {
    inspect: inspecting,
    refund: refunding,
    goodwill: refunding,
    exchange: exchanging,
    replace: replacing,
  };
  const at = (one: Order) => {
    const options = optionsOf(one, can);
    return { order: one, options, target: targetAt(one, options, asked) };
  };
  // A decision without an answer keeps its own step open, and no other.
  const kept = [inspecting, refunding, exchanging, replacing].flatMap((all) =>
    [...all.held].flatMap(([id, before]) => {
      const there = at(before);
      const { target } = there;
      return target && target.id === id && decisions[target.kind] === all ? [there] : [];
    }),
  );
  const { order, options, target } = kept[0] ?? at(now);
  const here = JSON.stringify([step, inspection, parcel, request]);
  const name = target && JSON.stringify([target.kind, target.id]);
  useLayoutEffect(() => {
    shown.current = { here, name };
    return () => {
      shown.current = undefined;
    };
  }, [here, name]);
  const place = { here, name };
  const text = useWords(words);
  const labels = useWords(orderWords);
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
  const choices = parcelsToChoose(options, asked);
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
    if (choices)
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
    switch (target?.kind) {
      case "inspect":
        return (
          <Inspect
            key={name}
            order={order}
            parcel={target.parcel}
            from={target.from}
            {...(target.request && { request: target.request })}
            deciding={inspecting.about(target.id, order, place)}
          />
        );
      case "goodwill":
        return (
          <Goodwill
            key={name}
            order={order}
            payments={target.payments}
            funding={target.funding}
            deciding={refunding.about(target.id, order, place)}
          />
        );
      case "refund":
        return (
          <ReviewRefund
            key={name}
            order={order}
            funding={target.funding}
            intent={{ kind: "return", inspection: target.inspection.id }}
            deciding={refunding.about(target.id, order, place)}
          />
        );
      case "exchange":
        return (
          <Exchange
            key={name}
            order={order}
            inspection={target.inspection}
            funding={target.funding}
            deciding={exchanging.about(target.id, order, place)}
          />
        );
      case "replace":
        return (
          <Replacement
            key={name}
            order={order}
            parcel={target.parcel}
            address={target.address}
            deciding={replacing.about(target.id, order, place)}
          />
        );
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
