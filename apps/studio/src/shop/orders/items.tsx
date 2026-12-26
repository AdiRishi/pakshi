import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import { Mark, Section, TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ImageOff } from "lucide-react";
import type { ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { useCollection } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { words } from "./words.ts";

/** What is in an order, for whoever packs it, and what it cost for whoever may see that. */
export function Items({ order }: { order: Order }) {
  const text = useWords(words);
  const hasPictures = order.lines.some(({ image }) => image);
  return (
    <Section title={text.items}>
      <ul aria-label={text.items} className="border-border divide-border divide-y border-y">
        {order.lines.map((line) => (
          <Item key={line.id} line={line} hasPicture={hasPictures} />
        ))}
      </ul>
      {useCan()("payments.read") && <Sums order={order} />}
    </Section>
  );
}

interface ItemProps {
  line: Order["lines"][number];
  /** Whether there is a place for one, so that the names stand below each other. */
  hasPicture: boolean;
}

function Item({ line, hasPicture }: ItemProps) {
  const text = useWords(words);
  const money = useMoney();
  const products = useCollection(productsCollection);
  const { product, image, sku, note, quantity, returned, missing, total } = line;
  const name = nameOfThing(line);
  return (
    <li className="flex gap-3 py-3">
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
          {quantity > 1 && <strong>{quantity} × </strong>}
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
        {missing > 0 && <Mark tone="bad">{text.itemsMissing(missing)}</Mark>}
        {returned > 0 && <span className="text-muted-foreground">{text.cameBack(returned)}</span>}
        {note && <p className="bg-muted rounded-ui mt-1 px-2.5 py-1.5">{text.wish(note)}</p>}
      </div>
      <span className="shrink-0 tabular-nums">{money(total)}</span>
    </li>
  );
}

function Sums({ order }: { order: Order }) {
  const text = useWords(words);
  const money = useMoney();
  const { discount, delivery, deliveryPrice, total, tax, refunded, isBack } = order;
  return (
    <dl className="grid gap-1">
      {discount && <Sum name={text.code(discount.code)}>−{money(discount.amount)}</Sum>}
      <Sum name={delivery || text.delivery}>{money(deliveryPrice)}</Sum>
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
