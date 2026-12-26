import { LinkList, Section, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { useSite } from "../../shell/site.ts";
import { useThings } from "../things.ts";
import { OrderMark } from "./order-mark.tsx";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

const most = 10;

interface OrdersOfProps {
  person: { readonly id: string; readonly name: string };
}

/** The list of orders with only those of one person. */
export const linkToOrdersOf = ({ id, name }: OrdersOfProps["person"]) => (
  <Link
    to="/orders"
    search={{ list: "all", filters: { person: { picked: [{ value: id, label: name }] } } }}
  />
);

/** The last orders of a person, on their page. Nothing if they have none. */
export function OrdersOf(props: OrdersOfProps) {
  const { shop } = useSite();
  const can = useCan();
  return shop && can("orders.read") && <Orders {...props} />;
}

function Orders({ person }: OrdersOfProps) {
  const text = useWords(words);
  const names = usePageNames();
  const { moment } = useFormat();
  const money = useMoney();
  const describe = useThings();
  const seesMoney = useCan()("payments.read");
  const { data } = useQuery(
    ask("orders.list", {
      search: null,
      show: "all",
      where: { person: person.id },
      orderBy: [],
      limit: most,
      cursor: null,
    }),
  );
  if (!data?.items.length) return null;
  return (
    <Section
      title={names.orders}
      action={
        data.nextCursor === null
          ? undefined
          : { label: text.lists.all, link: linkToOrdersOf(person) }
      }
    >
      <LinkList
        label={names.orders}
        rows={data.items.map((order) => ({
          id: order.id,
          label: order.number === null ? text.withoutNumber : text.order(order.number),
          link: <Link to="/orders/$order" params={{ order: nameOf(order) }} />,
          detail: (
            <span className="flex flex-wrap gap-x-3">
              <OrderMark order={order} />
              <span>{moment(order.at)}</span>
              <span>{describe(order.things)}</span>
            </span>
          ),
          end: seesMoney && money(order.total),
        }))}
      />
    </Section>
  );
}
