import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import { Mark, Section, TextLink, useFormat } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { ImageOff } from "lucide-react";
import type { ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { useCollection } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { isStillHere } from "./use-queue.ts";
import { words } from "./words.ts";

/** What is in an order, for whoever packs it, and what it cost for whoever may see that. */
export function Items({ order }: { order: Order }) {
  const text = useWords(words);
  const hasPictures = order.lines.some(({ image }) => image);
  // Whoever packs sees first what still goes out, and nothing of what was left out.
  const lines = isStillHere(order)
    ? [
        ...order.lines.filter(({ toSend }) => toSend > 0),
        ...order.lines.filter(
          ({ toSend, withBuyer, stranded }) => toSend === 0 && withBuyer + stranded > 0,
        ),
      ]
    : order.lines;
  const [first, ...others] = lines;
  // A wish that stands at every item is one for the whole order, and is read once.
  const wish = others.length > 0 && others.every(({ note }) => note === first?.note) && first?.note;
  return (
    <Section title={text.items}>
      {wish && <Wish note={wish} />}
      <ul aria-label={text.items} className="border-border divide-border divide-y border-y">
        {lines.map((line) => (
          <Item
            key={line.id}
            line={line}
            isHere={isStillHere(order)}
            showDay={lines.length > 1}
            hasPicture={hasPictures}
            hasWish={!wish}
            isCancelled={order.status === "cancelled"}
          />
        ))}
      </ul>
      {useCan()("payments.read") && <Sums order={order} />}
    </Section>
  );
}

interface ItemProps {
  line: Order["lines"][number];
  /** Whether it is still to be packed or collected. */
  isHere: boolean;
  showDay: boolean;
  /** Whether there is a place for one, so that the names stand below each other. */
  hasPicture: boolean;
  /** Whether its wish stands here, and not above all items. */
  hasWish: boolean;
  /** Of a cancelled order, nobody left anything out in particular. */
  isCancelled: boolean;
}

const Wish = ({ note }: { note: string }) => (
  <p className="bg-muted rounded-ui px-2.5 py-1.5">{useWords(words).wish(note)}</p>
);

function Item({ line, isHere, showDay, hasPicture, hasWish, isCancelled }: ItemProps) {
  const text = useWords(words);
  const money = useMoney();
  const { day } = useFormat();
  const products = useCollection(productsCollection);
  const { product, image, sku, note, missing, total } = line;
  const { quantity, toSend, withBuyer, stranded, cancelled, returned } = line;
  const count = isHere ? toSend : quantity;
  const name = nameOfThing(line);
  return (
    <li className={clsx("flex gap-3 py-3", isHere && toSend === 0 && "text-muted-foreground")}>
      {hasPicture &&
        (image ? (
          <img src={image.$image.url} alt="" className="bg-muted size-14 shrink-0 object-cover" />
        ) : (
          <span className="bg-muted text-muted-foreground flex size-14 shrink-0 items-center justify-center">
            <ImageOff aria-hidden className="size-4" />
          </span>
        ))}
      <div className="grid min-w-0 flex-1 content-start gap-0.5">
        <span className="wrap-anywhere">
          {/* Two of something are easily packed as one. */}
          {count > 1 && <strong>{count} × </strong>}
          {products ? (
            <TextLink
              link={
                <Link
                  to="/content/$collection/$id"
                  params={{ collection: productsCollection, id: product }}
                />
              }
            >
              {name}
            </TextLink>
          ) : (
            name
          )}
        </span>
        {sku && <span className="text-muted-foreground select-all">{sku}</span>}
        {showDay && line.comesOn && (
          <Mark tone="waiting">{text.waitsUntil(day(line.comesOn))}</Mark>
        )}
        {missing > 0 && <Mark tone="bad">{text.itemsMissing(missing)}</Mark>}
        {isHere && withBuyer > 0 && (
          <span className="text-muted-foreground">
            {toSend > 0 ? text.sentOf(withBuyer, toSend) : text.isGone}
          </span>
        )}
        {stranded > 0 && (
          <span className="text-muted-foreground">{text.didNotArrive(stranded)}</span>
        )}
        {cancelled > 0 && !isCancelled && (
          <span className="text-muted-foreground">{text.wasLeftOut(cancelled)}</span>
        )}
        {returned > 0 && <span className="text-muted-foreground">{text.cameBack(returned)}</span>}
        {note && hasWish && <Wish note={note} />}
      </div>
      <span className="shrink-0 tabular-nums">{money(total)}</span>
    </li>
  );
}

function Sums({ order }: { order: Order }) {
  const text = useWords(words);
  const money = useMoney();
  const { discount, delivery, deliveryPrice, fee, total, tax, refunded, isBack } = order;
  return (
    <dl className="grid gap-1">
      {discount && <Sum name={text.code(discount.code)}>−{money(discount.amount)}</Sum>}
      <Sum name={delivery || text.delivery}>
        {deliveryPrice.$money?.[0] === 0 ? text.free : money(deliveryPrice)}
      </Sum>
      {fee && <Sum name={fee.title}>{money(fee.amount)}</Sum>}
      <Sum name={<strong>{text.total}</strong>}>
        <strong>{money(total)}</strong>
      </Sum>
      {tax && <Sum name={text.tax}>{money(tax)}</Sum>}
      {refunded && <Sum name={isBack ? text.refunded : text.goesBack}>−{money(refunded)}</Sum>}
    </dl>
  );
}

const Sum = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div className="flex justify-between gap-6">
    <dt className="min-w-0 wrap-anywhere">{name}</dt>
    <dd className="shrink-0 tabular-nums">{children}</dd>
  </div>
);
