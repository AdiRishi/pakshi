import { sameNumberIn, wholeOf } from "@repo/definition/numbers";
import { math } from "@repo/definition/numbers/site";
import { addDays } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import { type Rate, taxRules } from "@repo/shop/tax";
import {
  Button,
  CheckField,
  DateField,
  Disclosure,
  FieldRow,
  Form,
  Loaded,
  MoneyField,
  Notice,
  NumberField,
  Page,
  RadioField,
  Section,
  SelectField,
  TextField,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useClock } from "../../shell/site.ts";
import {
  placeId,
  taxPlacesQuery,
  type TaxKind,
  type TaxPlace,
  type TaxRate,
  useCurrenciesIn,
} from "./data.ts";
import { useRateText } from "./rate-text.ts";
import { words } from "./words.ts";

const { taxInPiece } = taxRules(math);

function usePlace(id: string) {
  const query = useQuery(taxPlacesQuery);
  const place = query.data?.places.find((one) => placeId(one) === id);
  return { query, place };
}

export function KindPage() {
  const route = getRouteApi("/studio/settings/tax/$place/rate");
  const { kind: name = null } = route.useSearch();
  const { query, place } = usePlace(route.useParams().place);
  return (
    <Loaded from={query}>
      {() => {
        const kind = place?.kinds.find((one) => one.kind === name);
        return place && kind ? <RatesPage place={place} kind={kind} /> : <NotFound />;
      }}
    </Loaded>
  );
}

export function NewKind() {
  const { query, place } = usePlace(
    getRouteApi("/studio/settings/tax/$place/new").useParams().place,
  );
  return <Loaded from={query}>{() => (place ? <RatesPage place={place} /> : <NotFound />)}</Loaded>;
}

interface RatesPageProps {
  place: TaxPlace;
  /** A new one if it is left out. */
  kind?: TaxKind;
}

/** What one kind of goods is taxed with in one place, now and later. */
function RatesPage({ place, kind }: RatesPageProps) {
  const text = useWords(words);
  const navigate = useNavigate();
  const id = placeId(place);
  const seesAmounts = useCan()("payments.read");
  const title = kind ? text.kindIn(kind.title, place.name) : text.newKind(place.name);
  return (
    <Page
      title={title}
      back={{ label: text.title, link: <Link to="/settings/tax/$place" params={{ place: id }} /> }}
      saving={{
        done: text.saved,
        isNew: !kind,
        onSaved: () => {
          navigate({
            to: "/settings/tax/$place",
            params: { place: id },
            ignoreBlocker: true,
          }).catch(reportError);
        },
      }}
    >
      <div className="grid max-w-3xl gap-4">
        {kind && <Rates kind={kind} />}
        {kind ? (
          <Section title={kind.now ? text.newRate : text.firstRate} description={text.newRateWhy}>
            {seesAmounts || !kind.now?.cheaper ? (
              <RateForm place={place} kind={kind} />
            ) : (
              <p>{text.noAmounts}</p>
            )}
          </Section>
        ) : (
          <RateForm place={place} />
        )}
      </div>
    </Page>
  );
}

const dayBefore = (day: string) => addDays(day, -1);

function Rates({ kind }: { kind: TaxKind }) {
  const text = useWords(words);
  const { day } = useFormat();
  const { rate, whose } = useRateText();
  const [isOpen, setIsOpen] = useState(false);
  const { now, later, earlier } = kind;
  if (!now && !later.length && !earlier.length) return null;
  /** What ends a rate is the start of the next one. */
  const untilOf = (next: TaxRate | null | undefined) =>
    next?.from ? text.until(day(dayBefore(next.from))) : "";
  return (
    <Section title={text.rates}>
      <ul className="border-border divide-border divide-y border-y">
        {now && (
          <OneRate
            title={rate(now)}
            detail={[text.now, whose(now), untilOf(later[0])].filter(Boolean).join(". ")}
            rate={now}
            kind={kind}
          />
        )}
        {later.map((one, index) => (
          <OneRate
            key={one.id}
            title={rate(one)}
            detail={[text.later, `${text.from} ${day(one.from ?? "")}`, untilOf(later[index + 1])]
              .filter(Boolean)
              .join(". ")}
            rate={one}
            kind={kind}
          />
        ))}
      </ul>
      {earlier.length > 0 && (
        <Disclosure
          title={text.ended}
          summary={text.endedWhy}
          isOpen={isOpen}
          onOpenChange={setIsOpen}
        >
          <ul className="grid gap-2 pt-1">
            {earlier.map((one, index) => {
              const next = index === 0 ? now : earlier[index - 1];
              return (
                <li key={one.id}>
                  <span className="font-medium">{rate(one)}</span>
                  <span className="text-muted-foreground block">
                    {one.from && next?.from
                      ? text.since(day(one.from), day(dayBefore(next.from)))
                      : whose(one)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Disclosure>
      )}
    </Section>
  );
}

interface OneRateProps {
  title: string;
  detail: string;
  rate: TaxRate;
  kind: TaxKind;
}

function OneRate({ title, detail, rate, kind }: OneRateProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const write = useRateText().rate;
  const { id } = rate;
  const { place } = getRouteApi("/studio/settings/tax/$place").useParams();
  const whatThen = () => {
    if (rate !== kind.now || kind.earlier.length > 0) return text.backToBefore;
    if (kind.pakshis) return text.backToPakshis(write(kind.pakshis));
    return kind.kind === null ? text.backToNone : text.backToUsual;
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{detail}</p>
      </div>
      {id !== null && (
        <Button
          label={text.takeAway}
          about={title}
          asks={{
            kind: "delete",
            question: text.takeAwayTitle(title),
            consequence: whatThen(),
            confirm: text.takeAway,
          }}
          onAction={async () => {
            await api.call("taxes.delete_rate", { id });
            toast.success(text.takenAway);
            // Without any rate, a kind of the shop's own is no more.
            if (rate === kind.now && !kind.pakshis && !kind.later.length && !kind.earlier.length)
              await navigate({ to: "/settings/tax/$place", params: { place } });
            await client.invalidateQueries({ queryKey: taxPlacesQuery.queryKey });
          }}
        />
      )}
    </li>
  );
}

interface Values {
  kind: string;
  from: string | null;
  how: "taxed" | "exempt";
  name: string;
  percent: number | null;
  /** `null` where there is one tax. */
  secondName: string | null;
  secondPercent: number | null;
  hasLimit: boolean;
  limit: number | null;
  limitIn: string;
  lower: number | null;
}

function RateForm({ place, kind }: RatesPageProps) {
  const text = useWords(words);
  const { language, texts } = useUi();
  const client = useQueryClient();
  const { day, money } = useFormat();
  const { rate } = useRateText();
  const { today } = useClock();
  const seesAmounts = useCan()("payments.read");
  const currencies = useCurrenciesIn(place);
  const [first, second] = kind?.now?.parts ?? [];
  const lower = kind?.now?.cheaper;
  const form = useForm<Values>({
    saved: {
      kind: kind?.title ?? "",
      from: today,
      how: "taxed",
      name: first?.name ?? place.taxName,
      percent: null,
      secondName: second?.name ?? null,
      secondPercent: null,
      hasLimit: Boolean(lower),
      limit: lower?.upTo.$money[0] ?? null,
      limitIn: lower?.upTo.$money[1] ?? currencies[0] ?? "",
      lower: null,
    },
    required: ["kind", "from"],
    check: ({ how, name, percent, secondName, secondPercent, hasLimit, limit, lower: less }) => {
      const { missing } = texts.form;
      if (how === "exempt") return {};
      return {
        name: name.trim() ? undefined : missing,
        percent: percent === null ? missing : undefined,
        secondName: secondName === "" ? missing : undefined,
        secondPercent: secondName !== null && secondPercent === null ? missing : undefined,
        limit: hasLimit && !limit ? missing : undefined,
        lower: hasLimit && less === null ? missing : undefined,
      };
    },
    save: (values) =>
      atFields(async () => {
        const { country, region } = place;
        const isTaxed = values.how === "taxed";
        const partsWith = (percent: number | null) => [
          { name: values.name, percent: percent ?? 0 },
        ];
        await api.call("taxes.save_rate", {
          country,
          region,
          kind: kind ? kind.kind : values.kind,
          from: values.from ?? "",
          parts: isTaxed
            ? [
                ...partsWith(values.percent),
                ...(values.secondName === null
                  ? []
                  : [{ name: values.secondName, percent: values.secondPercent ?? 0 }]),
              ]
            : [],
          cheaper:
            isTaxed && values.hasLimit
              ? {
                  upTo: wireMoney(values.limit ?? 0, values.limitIn),
                  parts: partsWith(values.lower),
                }
              : null,
        });
        await client.invalidateQueries({ queryKey: taxPlacesQuery.queryKey });
        await client.invalidateQueries({ queryKey: ["attention.list"] });
      }),
  });
  const { values, change } = form;
  /** What the day means for the rates that are there. */
  const effectOf = (from: string | null) => {
    if (from === null || !kind) return undefined;
    const { now, later, earlier } = kind;
    const same = [now, ...later, ...earlier].find((one) => one?.id && one.from === from);
    if (same) return text.replaces(rate(same));
    if (from > today) {
      // Another planned rate can start before this one.
      const before = later.findLast((one) => one.from !== null && one.from < from) ?? now;
      return before ? text.startsLater(day(from), rate(before)) : text.startsLaterAlone(day(from));
    }
    return now?.id && now.from && from < now.from ? text.onlyBefore(rate(now)) : text.atOnce;
  };
  /**
   * What round prices have in them, because a rate of 20% isn't a fifth of the price. With a limit, there
   * is one price on each side of it.
   */
  const examples = () => {
    const { percent, secondName, secondPercent, hasLimit, limit, limitIn, lower: less } = values;
    const [usual] = currencies;
    if (percent === null || !usual || (hasLimit && (!limit || less === null))) return [];
    // The form refuses these, and no tax is worked out with them.
    if ([percent, secondPercent ?? 0, less ?? 0].some((one) => one < 0 || one > 100)) return [];
    const partsOf = (percents: readonly (number | null)[]) =>
      percents.map((one) => ({ name: "", ppm: math.ppmOf(one ?? 0) }));
    const parts = partsOf(secondName === null ? [percent] : [percent, secondPercent]);
    const write = (price: number, rate: Rate, currency: string) =>
      text.example(money(price, currency), money(taxInPiece(price, rate).tax, currency));
    if (!hasLimit || !limit) return [write(100 * wholeOf(usual), { parts, cheaper: null }, usual)];
    const rate = { parts, cheaper: { upTo: limit, currency: limitIn, parts: partsOf([less]) } };
    // The limit is without tax, so the next round price above it can still have the lower rate.
    let above = 10 ** String(limit).length;
    while (Number.isSafeInteger(above) && taxInPiece(above, rate).isLower) above *= 10;
    if (!Number.isSafeInteger(above)) return [];
    return [write(above / 10, rate, limitIn), write(above, rate, limitIn)];
  };
  const others = currencies.filter((one) => one !== values.limitIn);
  const rateField = { min: 0, max: 100, decimals: 4, unit: "%", isRequired: true } as const;
  return (
    <div className="max-w-lg">
      <Form form={form}>
        {!kind && <TextField label={text.kind} hint={text.kindHint} {...form.field("kind")} />}
        <RadioField
          label={text.howMuch}
          choices={[
            { value: "taxed", label: text.taxed },
            { value: "exempt", label: text.isExempt },
          ]}
          value={values.how}
          onChange={(how) => how && change("how", how)}
        />
        {values.how === "taxed" && (
          <>
            <FieldRow>
              <NumberField
                label={text.percent}
                hint={text.percentHint}
                {...form.field("percent")}
                {...rateField}
              />
              <TextField
                label={text.name}
                hint={text.nameHint}
                {...form.field("name")}
                isRequired
              />
            </FieldRow>
            {values.secondName !== null && (
              <FieldRow>
                <NumberField label={text.percent} {...form.field("secondPercent")} {...rateField} />
                <TextField
                  label={text.name}
                  {...form.field("secondName")}
                  value={values.secondName}
                  isRequired
                />
              </FieldRow>
            )}
            <div className="-mx-3">
              <Button
                label={values.secondName === null ? text.second : text.takeSecond}
                variant="quiet"
                onAction={() => change("secondName", values.secondName === null ? "" : null)}
              />
            </div>
            {seesAmounts && <CheckField label={text.hasLimit} {...form.field("hasLimit")} />}
            {values.hasLimit && (
              <FieldRow>
                <NumberField label={text.lower} {...form.field("lower")} {...rateField} />
                <MoneyField
                  label={text.limit}
                  hint={text.limitHint}
                  currency={values.limitIn}
                  {...form.field("limit")}
                  isRequired
                />
              </FieldRow>
            )}
            {values.hasLimit && others.length > 0 && (
              <>
                <SelectField
                  label={text.limitCurrency}
                  choices={[...new Set([values.limitIn, ...currencies])].map((value) => ({
                    value,
                    label: value,
                  }))}
                  {...form.field("limitIn")}
                  onChange={(chosen) => {
                    if (!chosen) return;
                    if (values.limit !== null)
                      change("limit", sameNumberIn(chosen, values.limit, values.limitIn));
                    change("limitIn", chosen);
                  }}
                />
                <Notice tone="waiting">
                  {text.limitOnly(values.limitIn, new Intl.ListFormat(language).format(others))}
                </Notice>
              </>
            )}
            <div className="text-muted-foreground grid gap-1 empty:hidden" aria-live="polite">
              {examples().map((example) => (
                <p key={example}>{example}</p>
              ))}
            </div>
          </>
        )}
        <DateField label={text.from} hint={effectOf(values.from)} {...form.field("from")} />
      </Form>
    </div>
  );
}
