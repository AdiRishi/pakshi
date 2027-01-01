import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import {
  Button,
  Facts,
  Figure,
  Figures,
  FormDialog,
  LinkList,
  Loaded,
  NumberField,
  Section,
  useForm,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeftRight, Infinity as Endless } from "lucide-react";
import { useState } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { backToList } from "../../lists/way.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRecorded } from "../../mutations/use-recorded.ts";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales, type Stock } from "../data.ts";
import { Adjust } from "./adjust.tsx";
import { Held } from "./held.tsx";
import { Movements } from "./history.tsx";
import { Incoming } from "./incoming.tsx";
import { inventoryWay } from "./inventory-page.tsx";
import { itemQuery, useLocations, type Item } from "./items.ts";
import { Available, ItemMark, numbersOf, OnHand } from "./numbers.tsx";
import { Recipe } from "./recipe.tsx";
import { TransferList } from "./transfers-page.tsx";
import { useStock } from "./use-stock.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/inventory/$item");

export function ItemPage() {
  const { item } = route.useParams();
  const query = useQuery(itemQuery(item));
  return <Loaded from={query}>{(found) => <ItemOf key={item} item={found} />}</Loaded>;
}

/** Leads back to the list that somebody came from, as they left it. */
function useBack() {
  const { from } = route.useSearch();
  const names = usePageNames();
  if (from === "products")
    return {
      label: names.products,
      link: (
        <Link
          to="/content/$collection"
          params={{ collection: productsCollection }}
          {...backToList(productsCollection)}
        />
      ),
    };
  return {
    label: names.stock,
    link: <Link to="/inventory" {...backToList(inventoryWay)} />,
  };
}

function ItemOf({ item }: { item: Item }) {
  const text = useWords(words);
  const { number } = useFormat();
  const back = useBack();
  const locations = useLocations();
  const [counting, setCounting] = useState<string>();
  const products = [...new Set(item.variants.map(({ product }) => product))];
  const { stocks } = useStock(products);
  const sold = stocks.filter(({ variant }) =>
    item.variants.some((user) => user.variant === variant),
  );
  const own = sold.find(({ variant }) => variant === item.id);
  const numbers = numbersOf(item);
  const isEndless = item.free === null;
  const isShared = item.variants.length > 1 || item.variants[0]?.units !== 1;
  const client = useQueryClient();
  const [isTracking, setIsTracking] = useState(false);
  // Goods that never run out have no shelf, so only an item of its own in one place can be one.
  const tracking: readonly Action[] =
    !own || isEndless || isShared || locations.isSeveral
      ? []
      : [
          {
            label: text.makeEndless,
            icon: <Endless aria-hidden />,
            asks: {
              kind: "stop",
              question: text.makeEndlessTitle,
              consequence: text.makeEndlessWhy,
              confirm: text.makeEndless,
            },
            onAction: async () => {
              await api.call("stock.count", countOf(own, null, crypto.randomUUID()));
              await refreshShopAndMoney(client);
            },
          },
        ];

  return (
    <Page
      title={item.name ?? text.unnamed}
      back={back}
      state={<ItemMark item={item} />}
      facts={item.sku ?? undefined}
      mainAction={
        !isEndless
          ? { label: text.adjustStock, onAction: () => setCounting("main") }
          : own && { label: text.countIt, onAction: () => setIsTracking(true) }
      }
      actions={
        locations.isSeveral && !isEndless
          ? [
              {
                label: text.transfer,
                icon: <ArrowLeftRight aria-hidden />,
                link: <Link to="/inventory/transfers/new" search={{ items: [item.id] }} />,
              },
            ]
          : []
      }
      more={[tracking]}
      aside={
        <>
          <CommittedTo item={item} />
          <SoldAs item={item} sold={sold} />
          {own && !isEndless && <Warning item={item} />}
        </>
      }
    >
      <Figures>
        <Figure
          label={text.available}
          {...(numbers.available !== null &&
            numbers.isCounted && { value: number(numbers.available) })}
        >
          {(numbers.available === null || !numbers.isCounted) && <Available {...numbers} />}
          {numbers.isCounted && numbers.held > 0 && (
            <p className="text-muted-foreground">{text.heldNow(number(numbers.held))}</p>
          )}
        </Figure>
        <Figure
          label={text.onHand}
          {...(numbers.onShelf !== null && numbers.isCounted && { value: number(numbers.onShelf) })}
        >
          {(numbers.onShelf === null || !numbers.isCounted) && <OnHand {...numbers} />}
        </Figure>
        <Figure label={text.committed} value={number(numbers.committed)} />
        <Figure label={text.incoming} value={number(numbers.coming)} />
      </Figures>
      {!isEndless && (
        <>
          {locations.isSeveral && <Places item={item} onCount={setCounting} />}
          <Incoming item={item} />
          {locations.isSeveral && <OnTheWay item={item.id} />}
          <Held item={item} sold={sold} />
        </>
      )}
      <Movements item={item.id} />
      {own && isTracking && <StartCounting own={own} close={() => setIsTracking(false)} />}
      {counting !== undefined && (
        <Adjust item={item} location={counting} close={() => setCounting(undefined)} />
      )}
    </Page>
  );
}

const countOf = <Key extends string>(
  { product, variant, revision, onShelf: from }: Stock,
  to: number | null,
  once: Key,
) => ({ once, changes: [{ product, variant, revision, from, to }] });

/** For something that never ran out until now. */
function StartCounting({ own, close }: { own: Stock; close: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const { decision, settled } = useRecorded(refreshShopAndMoney);
  const form = useForm<{ units: number | null }>({
    saved: { units: null },
    required: ["units"],
    save: async ({ units }) => {
      const outcome = await decision.send("stock.count", (once) => countOf(own, units, once));
      if (outcome.status !== "unanswered") await refreshShopAndMoney(client);
      return settled(outcome);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text.countIt}
      description={text.countItWhy}
      form={form}
      submit={text.saveCount}
      done={text.saved}
    >
      <NumberField
        label={text.units.count}
        hint={text.why.count}
        min={0}
        {...form.field("units")}
      />
    </FormDialog>
  );
}

/** What is where, with a count for each place. */
function Places({ item, onCount }: { item: Item; onCount: (location: string) => void }) {
  const text = useWords(words);
  const { number } = useFormat();
  const locations = useLocations();
  const isOpen = (id: string) => locations.open.some((one) => one.id === id);
  return (
    <Section title={text.locations}>
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="w-full tabular-nums">
          <thead className="text-muted-foreground text-start">
            <tr>
              <th className="py-1.5 pe-3 text-start font-medium">{text.location}</th>
              <th className="px-3 text-end font-medium">{text.onHand}</th>
              <th className="px-3 text-end font-medium max-sm:hidden">{text.committed}</th>
              <th className="px-3 text-end font-medium">{text.available}</th>
              <th className="px-3 text-end font-medium max-sm:hidden">{text.incoming}</th>
              <th>
                <span className="sr-only">{text.countHere}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {item.levels.map((level) => (
              <tr key={level.location} className="border-border border-t">
                <th scope="row" className="py-2 pe-3 text-start font-medium">
                  {locations.nameOf(level.location)}
                </th>
                <td className="px-3 text-end">
                  <OnHand {...level} />
                </td>
                <td className="px-3 text-end max-sm:hidden">{number(level.committed)}</td>
                <td className="px-3 text-end">
                  <Available {...numbersOf(item, level)} />
                </td>
                <td className="px-3 text-end max-sm:hidden">
                  {number(level.incoming + level.inTransit)}
                </td>
                <td className="py-1.5 text-end">
                  {isOpen(level.location) && (
                    <Button
                      label={text.countHere}
                      about={locations.nameOf(level.location)}
                      onAction={() => onCount(level.location)}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground">{text.drawsFrom}</p>
    </Section>
  );
}

function OnTheWay({ item }: { item: string }) {
  const text = useWords(words);
  const { data } = useQuery({ ...ask("stock.transfers", { item }), ...followsSales });
  const open = data?.filter(({ lines }) =>
    lines.some((line) => line.item === item && line.remaining > 0),
  );
  if (!open?.length) return null;
  return (
    <Section title={text.onTheWay}>
      <TransferList transfers={open} />
    </Section>
  );
}

function CommittedTo({ item }: { item: Item }) {
  const text = useWords(words);
  const { number, moment } = useFormat();
  const mayRead = useCan()("orders.read");
  const query = useQuery({
    ...ask("stock.commitments", { item: item.id }),
    ...followsSales,
    enabled: mayRead && item.promised > 0,
  });
  if (!item.promised) return null;
  return (
    <Section title={text.committedTo}>
      {mayRead ? (
        <Loaded from={query}>
          {(orders) => (
            <LinkList
              label={text.committedTo}
              rows={orders.flatMap(({ id, number: order, name, at, units }) =>
                order === null
                  ? []
                  : [
                      {
                        id,
                        label: text.order(order),
                        detail: [name, moment(at)].filter(Boolean).join(" · "),
                        end: number(units),
                        link: <Link to="/orders/$order" params={{ order }} />,
                      },
                    ],
              )}
            />
          )}
        </Loaded>
      ) : (
        <p>{text.waitsFor(item.promised)}</p>
      )}
    </Section>
  );
}

/** Everything that buyers can choose and that takes this item off the shelf. */
function SoldAs({ item, sold }: { item: Item; sold: readonly Stock[] }) {
  const text = useWords(words);
  const { number } = useFormat();
  const mayOpen = useCan()("products.read");
  const [editing, setEditing] = useState<Stock>();
  const unitsOf = (variant: string) =>
    item.variants.find((one) => one.variant === variant)?.units ?? 1;
  return (
    <Section title={text.soldAs}>
      {!item.variants.length && <p className="text-muted-foreground">{text.usedNowhere}</p>}
      <ul aria-label={text.soldAs} className="divide-border divide-y empty:hidden">
        {sold.map((one) => (
          <li key={one.variant} className="grid gap-1 py-2.5 first:pt-0 last:pb-0">
            <span className="font-medium wrap-anywhere">{nameOfThing(one) || text.unnamed}</span>
            <span className="text-muted-foreground">
              {[
                text.uses(unitsOf(one.variant)),
                one.components.length > 1 && text.kitOf(one.components.length),
                !one.isOnSale
                  ? text.marks.offSale
                  : !one.isCounted
                    ? text.marks.uncounted
                    : one.sellable !== null && text.canSell(number(one.sellable)),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="flex flex-wrap gap-2">
              {mayOpen && (
                <Button
                  label={text.openProduct}
                  about={nameOfThing(one)}
                  variant="quiet"
                  link={
                    <Link
                      to="/content/$collection/$id"
                      params={{ collection: productsCollection, id: one.product }}
                    />
                  }
                />
              )}
              <Button
                label={text.editRecipe}
                about={nameOfThing(one)}
                variant="quiet"
                onAction={() => setEditing(one)}
              />
            </span>
          </li>
        ))}
      </ul>
      {editing && <Recipe sold={editing} close={() => setEditing(undefined)} />}
    </Section>
  );
}

function Warning({ item }: { item: Item }) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm({
    saved: { lowAt: item.lowAt },
    save: async ({ lowAt }) => {
      await api.call("stock.set_warnings", { changes: [{ variant: item.id, lowAt }] });
      await refreshShopAndMoney(client);
    },
  });
  return (
    <Section
      title={text.works.warnings}
      action={{ label: text.changeIt, onAction: () => setIsOpen(true) }}
    >
      <Facts
        items={[[text.units.warnings, item.lowAt === null ? text.followsShop : number(item.lowAt)]]}
      />
      <FormDialog
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        title={text.works.warnings}
        description={item.name ?? text.unnamed}
        form={form}
        submit={text.saveWarnings}
        done={text.saved}
      >
        <NumberField
          label={text.units.warnings}
          hint={text.why.warnings}
          min={1}
          {...form.field("lowAt")}
        />
      </FormDialog>
    </Section>
  );
}
