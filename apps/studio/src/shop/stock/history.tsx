import { Button, Empty, Loaded, Section, SidePanel, TextLink, Timeline, useFormat } from "@repo/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useLocations } from "./items.ts";
import { words } from "./words.ts";

type Move = Answer<"stock.history">["items"][number];
const start: number | null = null;

interface StockHistoryProps {
  variant: string;
  /** Such as "Moor jumper, S". */
  name: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/** The same beside a product, whose variant can use several items. */
export function StockHistory({ variant, name, isOpen, onOpenChange }: StockHistoryProps) {
  const text = useWords(words);
  return (
    <SidePanel
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={name}
      description={text.historyWhy}
    >
      {isOpen && <Moves of={{ variant }} />}
    </SidePanel>
  );
}

/** Why there are as many of an item as there are. */
export function Movements({ item }: { item: string }) {
  const text = useWords(words);
  return (
    <Section title={text.history} description={text.historyWhy}>
      <Moves of={{ item }} />
    </Section>
  );
}

function Moves({ of }: { of: { readonly item: string } | { readonly variant: string } }) {
  const text = useWords(words);
  const query = useInfiniteQuery({
    queryKey: ["stock.history", of],
    queryFn: ({ pageParam }) => api.call("stock.history", { ...of, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
  const describe = useMove();
  return (
    <Loaded from={query}>
      {(moves) =>
        moves.length ? (
          <>
            <Timeline label={text.history} items={moves.map(describe)} />
            {query.hasNextPage && (
              <Button
                label={text.more}
                onAction={async () => {
                  await query.fetchNextPage();
                }}
              />
            )}
          </>
        ) : (
          <Empty title={text.noHistory} />
        )
      }
    </Loaded>
  );
}

function useMove() {
  const text = useWords(words);
  const { number } = useFormat();
  const mayOpen = useCan()("orders.read");
  const { isSeveral, nameOf } = useLocations();
  const signed = (units: number) => text.signed(units > 0, number(Math.abs(units)));
  return ({ id, at, by, reason, units, free, order, note, location, source }: Move) => {
    const isSame = reason === "counted" && units === 0;
    const said = free === null ? text.reasons[reason] : `${signed(units)} ${text.reasons[reason]}`;
    const what = isSame ? text.asItWas : said;
    const named = order && (order.number === null ? text.oldOrder : text.order(order.number));
    const isTransfer = reason === "transfer_in" || reason === "transfer_out";
    return {
      id: String(id),
      at,
      title: by === null ? what : `${what}, ${by}`,
      detail: (
        <>
          {named !== null && (
            <span className="block">
              {order?.number && mayOpen ? (
                <TextLink link={<Link to="/orders/$order" params={{ order: order.number }} />}>
                  {named}
                </TextLink>
              ) : (
                named
              )}
            </span>
          )}
          {isTransfer && source !== null && (
            <span className="block">
              <TextLink link={<Link to="/inventory/transfers/$id" params={{ id: source }} />}>
                {text.openTransfer}
              </TextLink>
            </span>
          )}
          {note !== null && <span className="block wrap-anywhere">{note}</span>}
          <span className="block">
            {[
              isSeveral && location !== null && nameOf(location),
              free !== null && text.freeAfter(number(free)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </>
      ),
    };
  };
}
