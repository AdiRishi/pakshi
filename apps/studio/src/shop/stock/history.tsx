import { Button, Empty, Loaded, SidePanel, TextLink, Timeline, useFormat } from "@repo/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { words } from "./words.ts";

interface StockHistoryProps {
  variant: string;
  /** Such as "Moor jumper, S". */
  name: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/** Why there are as many of something as there are. */
export function StockHistory({ variant, name, isOpen, onOpenChange }: StockHistoryProps) {
  const text = useWords(words);
  return (
    <SidePanel
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={name}
      description={text.historyWhy}
    >
      {isOpen && <Moves variant={variant} />}
    </SidePanel>
  );
}

type Move = Answer<"stock.history">["items"][number];
const start: number | null = null;

function Moves({ variant }: { variant: string }) {
  const text = useWords(words);
  const query = useInfiniteQuery({
    queryKey: ["stock.history", variant],
    queryFn: ({ pageParam }) => api.call("stock.history", { variant, cursor: pageParam }),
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
  const signed = (units: number) => (units > 0 ? `+${number(units)}` : number(units));
  return ({ id, at, by, reason, units, free, order, note }: Move) => {
    const isSame = reason === "counted" && units === 0;
    const said =
      reason === "endless" ? text.reasons.endless : `${signed(units)} ${text.reasons[reason]}`;
    const what = isSame ? text.asItWas : said;
    const named = order && (order.number === null ? text.oldOrder : text.order(order.number));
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
          {note !== null && <span className="block wrap-anywhere">{note}</span>}
          {free !== null && <span className="block">{text.freeAfter(number(free))}</span>}
        </>
      ),
    };
  };
}
