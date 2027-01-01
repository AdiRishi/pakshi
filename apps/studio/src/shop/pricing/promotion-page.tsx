import { wholeOf } from "@repo/definition/numbers";
import { math } from "@repo/definition/numbers/site";
import { wireMoney } from "@repo/definition/wire";
import {
  CheckField,
  Facts,
  FieldRow,
  Fields,
  Form,
  Loaded,
  MoneyField,
  Notice,
  NumberField,
  RadioField,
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
import { Archive, RefreshCw } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { usualMarket } from "../markets.ts";
import { listsQuery, promotionQuery, saving } from "./data.ts";
import { words } from "./promotion-words.ts";
import { StandingMark, useGives } from "./promotions-page.tsx";
import { discountOn, isTogether, stateOfList, type PriceList, type Promotion } from "./rules.ts";
import {
  MarketField,
  useWallTime,
  WhenFields,
  WhoField,
  WithCurrencies,
  type CurrencyOf,
} from "./terms.tsx";
import { words as termWords } from "./words.ts";

export function NewPromotion() {
  const { from } = getRouteApi("/studio/shop/promotions/new").useSearch();
  return from === undefined ? <PromotionForm /> : <AnotherCode id={from} />;
}

/** Follows how many uses the old code has left while somebody writes the new one. */
function AnotherCode({ id }: { id: string }) {
  const query = useQuery({ ...promotionQuery(id), ...followsSales });
  // Once it is archived, here or by a colleague, the form still has what it started from.
  const [last, setLast] = useState(query.data);
  if (query.data && query.data !== last) setLast(query.data);
  return (
    <Loaded from={query}>
      {(promotion) => {
        const replaces = promotion ?? last;
        return replaces ? <PromotionForm replaces={replaces} /> : <NotFound />;
      }}
    </Loaded>
  );
}

export function PromotionPage() {
  const { id } = getRouteApi("/studio/shop/promotions/$id").useParams();
  return (
    <Loaded from={useQuery({ ...promotionQuery(id), ...followsSales })}>
      {(promotion) => (promotion ? <PromotionForm key={id} promotion={promotion} /> : <NotFound />)}
    </Loaded>
  );
}

interface Values {
  readonly code: string;
  readonly market: string | null;
  readonly kind: "percent" | "amount";
  readonly percent: number | null;
  readonly amount: number | null;
  readonly group: string | null;
  readonly from: string | null;
  readonly until: string | null;
  readonly least: number | null;
  readonly most: number | null;
  /** For a new code in place of one with a limit. `null` until somebody has decided. */
  readonly uses: "remaining" | "new" | "unlimited" | null;
  readonly combines: boolean;
}

interface PromotionFormProps {
  promotion?: Promotion;
  /** The one that goes on under another code. */
  replaces?: Promotion;
}

/** A discount code. Without `promotion` it is a new one. */
function PromotionForm(props: PromotionFormProps) {
  return (
    <WithCurrencies market={(props.promotion ?? props.replaces)?.market ?? usualMarket}>
      {(currencyOf) => <PromotionEditor {...props} currencyOf={currencyOf} />}
    </WithCurrencies>
  );
}

function PromotionEditor({
  promotion,
  replaces,
  currencyOf,
}: PromotionFormProps & { currencyOf: CurrencyOf }) {
  const text = useWords(words);
  const terms = useWords(termWords);
  const names = usePageNames();
  const { number } = useFormat();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { toField, toTime } = useWallTime();
  const givesOf = useGives();
  const [id] = useState(() => promotion?.id ?? crypto.randomUUID());
  const known = promotion ?? replaces;
  const limit = replaces?.most ?? null;
  const usesLeft = limit !== null && replaces ? Math.max(0, limit - replaces.used) : 0;

  const form = useForm<Values>({
    saved: {
      code: promotion?.code ?? "",
      market: known?.market ?? "default",
      kind: known && "amount" in known.takes ? "amount" : "percent",
      percent: known && "percent" in known.takes ? known.takes.percent : null,
      amount: known && "amount" in known.takes ? known.takes.amount.$money[0] : null,
      group: known?.group ?? null,
      from: toField(known?.from ?? null),
      until: toField(known?.until ?? null),
      least: known?.least?.$money[0] ?? null,
      most: known?.most ?? null,
      uses: usesLeft > 0 ? "remaining" : null,
      combines: known?.combineWithLists ?? false,
    },
    required: ({ kind, uses }) => [
      "code",
      kind,
      ...(limit === null ? [] : (["uses"] as const)),
      ...(uses === "new" ? (["most"] as const) : []),
    ],
    check: ({ kind, percent, amount, from, until }) => ({
      percent:
        kind === "percent" && percent !== null && (percent < 1 || percent > 100)
          ? text.wholePercent
          : undefined,
      amount: kind === "amount" && amount === 0 ? text.aboveZero : undefined,
      until: from !== null && until !== null && from >= until ? terms.backwards : undefined,
    }),
    save: (values) =>
      atFields(() =>
        saving(client, () =>
          api.call("pricing.save_promotion", {
            id,
            revision: promotion?.revision ?? 0,
            market: values.market ?? "default",
            code: values.code.trim(),
            takes:
              values.kind === "percent"
                ? { percent: values.percent ?? 0 }
                : { amount: wireMoney(values.amount ?? 0, currencyOf(values.market)) },
            group: values.group,
            from: toTime(values.from),
            until: toTime(values.until),
            least: values.least ? wireMoney(values.least, currencyOf(values.market)) : null,
            most: limit === null || values.uses === "new" ? values.most : null,
            combineWithLists: values.combines,
            ...(replaces && {
              replaces: {
                id: replaces.id,
                revision: replaces.revision,
                uses: values.uses === "remaining" ? "remaining" : "new",
              },
            }),
          }),
        ),
      ),
  });
  const { values } = form;
  const marketId = values.market ?? "default";
  const currency = currencyOf(marketId);
  const now = useNow();
  const lists = useQuery(listsQuery);
  const period = { from: toTime(values.from), until: toTime(values.until) };
  const inMarket = (all: readonly PriceList[]) => all.filter((list) => list.market === marketId);
  const beside = (all: readonly PriceList[]) =>
    inMarket(all).filter(
      (list) =>
        isTogether(list, period) && ["active", "scheduled"].includes(stateOfList(list, now)),
    );

  const title = promotion?.code ?? (replaces ? text.anotherTitle(replaces.code) : text.add);
  return (
    <Page
      title={title}
      back={{ label: names.promotions, link: <Link to="/shop/promotions" /> }}
      {...(promotion && {
        state: <StandingMark standing={promotion.standing} />,
        facts: givesOf(promotion),
        more: [
          [
            {
              label: text.another,
              icon: <RefreshCw aria-hidden />,
              link: <Link to="/shop/promotions/new" search={{ from: promotion.id }} />,
            },
          ],
          [
            {
              label: text.archive,
              icon: <Archive aria-hidden />,
              asks: {
                kind: "stop",
                question: text.archiveTitle(promotion.code),
                consequence: text.archiveWhy,
                confirm: text.archiveDo,
              },
              onAction: async () => {
                const { revision } = promotion;
                await saving(client, () => api.call("pricing.archive_promotion", { id, revision }));
                toast.success(text.archived(promotion.code));
                await navigate({ to: "/shop/promotions", ignoreBlocker: true });
              },
            },
          ],
        ],
      })}
      saving={{
        isNew: !promotion,
        submit: promotion ? undefined : replaces ? text.replaceDo : text.save,
        done: promotion ? text.saved : replaces ? text.replaced(replaces.code) : text.created,
        onSaved: () => {
          if (!promotion)
            navigate({
              to: "/shop/promotions/$id",
              params: { id },
              replace: true,
              ignoreBlocker: true,
            }).catch(reportError);
        },
      }}
      aside={
        <>
          <Example values={values} currency={currency} />
          <Section title={text.rules}>
            <p className="text-pretty">{text.oneCode}</p>
            <Loaded from={lists}>
              {(all) => {
                const names = beside(all).map(({ name }) => name);
                return (
                  <p className="text-pretty">
                    {names.length === 0
                      ? text.noLists
                      : (values.combines ? text.listsToo : text.listsStop)(names)}
                  </p>
                );
              }}
            </Loaded>
          </Section>
          {promotion && (
            <Section title={text.used}>
              <p>
                {promotion.most === null
                  ? number(promotion.used)
                  : text.usedOf(number(promotion.used), number(promotion.most))}
              </p>
              <p className="text-muted-foreground text-pretty">{terms.pastOrders}</p>
            </Section>
          )}
        </>
      }
    >
      {replaces && (
        <Notice tone="waiting" title={text.replaces(replaces.code)}>
          {text.replacesWhy} {limit !== null && usesLeft === 0 && text.noneLeft}
        </Notice>
      )}
      <Form form={form}>
        {promotion ? (
          <Facts
            items={[
              [
                text.code,
                <>
                  <span className="font-semibold">{promotion.code}</span>
                  <span className="text-muted-foreground block">
                    {text.fixedCode}{" "}
                    <TextLink
                      link={<Link to="/shop/promotions/new" search={{ from: promotion.id }} />}
                    >
                      {text.another}
                    </TextLink>
                  </span>
                </>,
              ],
            ]}
          />
        ) : (
          <TextField
            label={text.code}
            hint={text.codeHint}
            {...form.field("code")}
            onChange={(code) => form.change("code", code.toUpperCase())}
          />
        )}
        <MarketField
          isNew={!known}
          {...form.field("market")}
          onChange={(market) => {
            form.change("market", market);
            // An amount of one currency means something else in another.
            form.change("amount", null);
            form.change("least", null);
          }}
        />
        <Fields title={text.what} description={text.whatWhy}>
          <RadioField
            label={text.what}
            isLabelHidden
            choices={[
              { value: "percent", label: text.percent },
              { value: "amount", label: text.amount },
            ]}
            {...form.field("kind")}
            onChange={(kind) => form.change("kind", kind ?? "percent")}
          />
          {values.kind === "percent" ? (
            <NumberField
              label={text.howManyPercent}
              unit="%"
              min={1}
              max={100}
              {...form.field("percent")}
            />
          ) : (
            <MoneyField label={text.howMuch} currency={currency} {...form.field("amount")} />
          )}
        </Fields>
        <Fields title={text.whoAndWhen}>
          <WhoField {...form.field("group")} />
          <WhenFields from={form.field("from")} until={form.field("until")} />
        </Fields>
        <Fields title={text.limits}>
          <FieldRow>
            <MoneyField
              label={text.least}
              hint={text.leastHint}
              currency={currency}
              {...form.field("least")}
            />
            {limit === null && (
              <NumberField label={text.most} hint={text.mostHint} min={1} {...form.field("most")} />
            )}
          </FieldRow>
          {limit !== null && (
            <RadioField
              label={text.most}
              choices={[
                ...(usesLeft > 0
                  ? [
                      {
                        value: "remaining" as const,
                        label: text.usesLeft(number(usesLeft), number(limit)),
                        hint: text.usesLeftWhy,
                      },
                    ]
                  : []),
                { value: "new", label: text.newLimit },
                { value: "unlimited", label: text.noLimit },
              ]}
              {...form.field("uses")}
            />
          )}
          {values.uses === "new" && (
            <NumberField
              label={text.newMost}
              hint={text.mostOnly}
              min={1}
              {...form.field("most")}
            />
          )}
          {(inMarket(lists.data ?? []).length > 0 || values.combines) && (
            <CheckField
              label={text.combines}
              hint={text.combinesHint}
              {...form.field("combines")}
            />
          )}
        </Fields>
      </Form>
    </Page>
  );
}

/** An order that is easy to reckon with, and large enough for the code. */
function Example({ values, currency }: { values: Values; currency: string }) {
  const text = useWords(words);
  const { money } = useFormat();
  const { kind, percent, amount, code } = values;
  const takes =
    kind === "percent"
      ? percent !== null && percent >= 1 && percent <= 100 && { percent }
      : amount !== null && amount > 0 && { amount };
  if (!takes || currency === "") return null;
  const least = values.least ?? 0;
  const subtotal = Math.max(100 * wholeOf(currency), least);
  const off = discountOn(subtotal, takes);
  return (
    <Section title={text.example}>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 tabular-nums [&>dd]:text-end">
        <dt>{text.products}</dt>
        <dd>{money(subtotal, currency)}</dd>
        <dt className="wrap-anywhere">{code || text.code}</dt>
        <dd>{money(-off, currency)}</dd>
        <dt>{text.delivery}</dt>
        <dd>{text.asUsual}</dd>
        <dt className="font-semibold">{text.pays}</dt>
        <dd className="font-semibold">{money(math.exact(subtotal).minus(off).units, currency)}</dd>
      </dl>
      {least > 0 && (
        <p className="text-muted-foreground text-pretty">{text.tooSmall(money(least, currency))}</p>
      )}
    </Section>
  );
}
