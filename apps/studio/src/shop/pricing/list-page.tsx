import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import {
  Facts,
  Fields,
  Form,
  Loaded,
  Section,
  TextField,
  TextLink,
  toast,
  useForm,
  useFormat,
  useNow,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Archive, CalendarX } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { usualMarket } from "../markets.ts";
import {
  codesQuery,
  listsQuery,
  mostPrices,
  saving,
  variantsQuery,
  type PricedVariant,
} from "./data.ts";
import { fieldOf, listed, type ListValues } from "./list-fields.ts";
import { PricesOfList } from "./list-prices.tsx";
import { words } from "./list-words.ts";
import { ListMark } from "./lists-page.tsx";
import {
  isTogether,
  listsBeside,
  priceAt,
  stateOfList,
  type PriceList,
  type Promotion,
} from "./rules.ts";
import {
  MarketField,
  useTerms,
  useWallTime,
  WhenFields,
  WhoField,
  WithCurrencies,
  type CurrencyOf,
} from "./terms.tsx";
import { words as termWords } from "./words.ts";

export const NewPriceList = () => <ListForm />;

export function PriceListPage() {
  const { id } = getRouteApi("/studio/shop/price-lists/$id").useParams();
  return (
    <Loaded from={useQuery(listsQuery)}>
      {(all) => {
        const list = all.find((one) => one.id === id);
        return list ? <ListForm key={id} list={list} /> : <NotFound />;
      }}
    </Loaded>
  );
}

interface ListFormProps {
  list?: PriceList;
}

/** Special prices for a group or a time. Without `list` it is a new one. */
function ListForm(props: ListFormProps) {
  return (
    <WithCurrencies market={props.list?.market ?? usualMarket}>
      {(currencyOf) => <ListEditor {...props} currencyOf={currencyOf} />}
    </WithCurrencies>
  );
}

function ListEditor({ list, currencyOf }: ListFormProps & { currencyOf: CurrencyOf }) {
  const text = useWords(words);
  const terms = useWords(termWords);
  const names = usePageNames();
  const { number } = useFormat();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { toField, toTime } = useWallTime();
  const now = useNow();
  const [id] = useState(() => list?.id ?? crypto.randomUUID());
  const [added, setAdded] = useState<readonly PricedVariant[]>([]);

  const asList = (from: ListValues): PriceList => ({
    id,
    revision: list?.revision ?? 0,
    name: from.name.trim(),
    market: from.market ?? "default",
    group: from.group,
    from: toTime(from.from),
    until: toTime(from.until),
    prices: listed(from).flatMap(({ variant, price }) =>
      price === null ? [] : [{ variant, price: wireMoney(price, currencyOf(from.market)) }],
    ),
  });

  const form = useForm<ListValues>({
    saved: {
      name: list?.name ?? "",
      market: list?.market ?? "default",
      group: list?.group ?? null,
      from: toField(list?.from ?? null),
      until: toField(list?.until ?? null),
      ...Object.fromEntries(
        (list?.prices ?? []).map(({ variant, price }) => [fieldOf(variant), price.$money[0]]),
      ),
    },
    required: (values) => [
      "name",
      ...listed(values).flatMap(({ variant, price }) => (price === null ? fieldOf(variant) : [])),
    ],
    check: (values) => {
      const prices = listed(values);
      const missing = prices.filter(({ price }) => price === null).length;
      return {
        until:
          values.from !== null && values.until !== null && values.from >= values.until
            ? terms.backwards
            : undefined,
        // No field has this name, so the page says it beside the button.
        "price all": !prices.length
          ? text.noneInList
          : missing
            ? text.missing(missing, number(missing))
            : prices.length > mostPrices
              ? text.tooMany(number(mostPrices))
              : undefined,
      };
    },
    save: (values) =>
      atFields(() => saving(client, () => api.call("pricing.save_list", asList(values)))),
  });
  const { values } = form;
  const marketId = values.market ?? "default";
  const currency = currencyOf(marketId);
  const draft = asList(values);

  const saved = list?.prices.map(({ variant }) => variant) ?? [];
  const about = useQuery({ ...variantsQuery(marketId, saved), enabled: saved.length > 0 });
  const known = new Map(
    [...(about.data?.items ?? []), ...added].map((variant) => [variant.variant, variant]),
  );
  const rows = [...known.values()].filter(({ variant }) => values[fieldOf(variant)] !== undefined);
  const state = list && stateOfList(list, now);

  return (
    <Page
      title={list?.name ?? text.add}
      back={{ label: names.priceLists, link: <Link to="/shop/price-lists" /> }}
      {...(list && {
        state: <ListMark list={list} />,
        more: [
          [
            ...(state === "active"
              ? [
                  {
                    label: text.endNow,
                    icon: <CalendarX aria-hidden />,
                    asks: {
                      kind: "stop",
                      question: text.endTitle(list.name),
                      consequence: text.endWhy,
                      confirm: text.endDo,
                    },
                    onAction: async () => {
                      await saving(client, () =>
                        api.call("pricing.save_list", { ...list, until: Date.now() }),
                      );
                      toast.success(text.endedNow(list.name));
                    },
                  } as const,
                ]
              : []),
            {
              label: text.archive,
              icon: <Archive aria-hidden />,
              asks: {
                kind: "stop",
                question: text.archiveTitle(list.name),
                consequence: text.archiveWhy,
                confirm: text.archiveDo,
              },
              onAction: async () => {
                const { revision } = list;
                await saving(client, () => api.call("pricing.archive_list", { id, revision }));
                toast.success(text.archived(list.name));
                await navigate({ to: "/shop/price-lists", ignoreBlocker: true });
              },
            },
          ],
        ],
      })}
      saving={{
        isNew: !list,
        submit: list ? undefined : text.save,
        done: list ? text.saved : text.created,
        onSaved: () => {
          if (!list)
            navigate({
              to: "/shop/price-lists/$id",
              params: { id },
              replace: true,
              ignoreBlocker: true,
            }).catch(reportError);
        },
      }}
      aside={<Beside draft={draft} rows={rows} />}
    >
      <Form form={form}>
        <TextField label={terms.name} hint={text.nameHint} {...form.field("name")} />
        <MarketField
          isNew={!list}
          {...form.field("market")}
          onChange={(market) => {
            form.change("market", market);
            // Each market has regular prices of its own, in its own currency.
            for (const { variant } of listed(values)) form.change(fieldOf(variant), undefined);
            setAdded([]);
          }}
        />
        <Fields title={text.whoAndWhen}>
          <WhoField {...form.field("group")} />
          <WhenFields from={form.field("from")} until={form.field("until")} />
        </Fields>
        <Loaded from={saved.length ? about : { ...about, data: null }}>
          {() => (
            <PricesOfList
              key={marketId}
              form={form}
              rows={rows}
              market={marketId}
              currency={currency}
              onAdd={(variants) => {
                setAdded((all) => [...all, ...variants]);
                for (const { variant } of variants)
                  if (values[fieldOf(variant)] === undefined) form.change(fieldOf(variant), null);
              }}
            />
          )}
        </Loaded>
      </Form>
    </Page>
  );
}

interface BesideProps {
  draft: PriceList;
  rows: readonly PricedVariant[];
}

/** What the list comes to for a buyer, with everything else that counts in its market. */
function Beside(props: BesideProps) {
  const text = useWords(words);
  const terms = useWords(termWords);
  const lists = useQuery(listsQuery);
  const codes = useQuery(codesQuery(props.draft.market));
  return (
    <>
      <Loaded from={lists}>{(all) => <WithLists {...props} lists={all} />}</Loaded>
      <Section title={text.codes}>
        <Loaded from={codes}>{(all) => <WithCodes draft={props.draft} codes={all} />}</Loaded>
      </Section>
      <p className="text-muted-foreground px-1 text-pretty">{terms.pastOrders}</p>
    </>
  );
}

function WithCodes({ draft, codes }: Pick<BesideProps, "draft"> & { codes: readonly Promotion[] }) {
  const text = useWords(words);
  const meeting = codes.filter((code) => isTogether(code, draft));
  const stopped = meeting.filter(({ combineWithLists }) => !combineWithLists);
  const combined = meeting.filter(({ combineWithLists }) => combineWithLists);
  return (
    <>
      {meeting.length === 0 && <p>{text.noCodes}</p>}
      {stopped.length > 0 && (
        <p className="text-pretty">{text.codesStop(stopped.map(({ code }) => code))}</p>
      )}
      {combined.length > 0 && (
        <p className="text-pretty">{text.codesToo(combined.map(({ code }) => code))}</p>
      )}
    </>
  );
}

function WithLists({ draft, rows, lists }: BesideProps & { lists: readonly PriceList[] }) {
  const text = useWords(words);
  const { money, number, momentInside } = useFormat();
  const now = useNow();
  const { nameOfGroup } = useTerms();
  const others = listsBeside(draft, lists, now);
  const [first] = rows.filter(({ variant }) => draft.prices.some((one) => one.variant === variant));
  const at = Math.max(now, draft.from ?? 0);
  const all = [
    draft,
    ...lists.filter(({ id, market }) => id !== draft.id && market === draft.market),
  ];
  const pays = (group: string | null) =>
    first?.price && priceAt(first.variant, first.price.$money[0], { lists: all, group, at });
  const theirs = pays(draft.group);
  const everyones = draft.group === null ? null : pays(null);
  const currency = first?.price?.$money[1] ?? "";
  return (
    <>
      {first && theirs && (
        <Section title={text.pays}>
          <p className="font-medium text-pretty">{nameOfThing(first)}</p>
          <Facts
            items={[
              [nameOfGroup(draft.group), money(theirs.price, currency)],
              [text.everyoneElse, everyones && money(everyones.price, currency)],
              [
                text.regular,
                first.price &&
                  everyones?.price !== first.price.$money[0] &&
                  money(...first.price.$money),
              ],
            ]}
          />
          <p className="text-muted-foreground text-pretty">
            {text.asOf(at === now ? text.now : text.onStart(momentInside(at)))}{" "}
            {theirs.list && theirs.list.id !== draft.id && text.fromOther(theirs.list.name)}
          </p>
        </Section>
      )}
      <Section title={text.order}>
        <p className="text-pretty">{text.lowest}</p>
        {others.length > 0 && (
          <ul className="grid gap-2">
            {others.map(({ list, shared }) => (
              <li key={list.id}>
                <TextLink link={<Link to="/shop/price-lists/$id" params={{ id: list.id }} />}>
                  {list.name}
                </TextLink>
                <span className="text-muted-foreground block text-pretty">
                  {text.alsoIn(shared, number(shared), nameOfGroup(list.group))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
