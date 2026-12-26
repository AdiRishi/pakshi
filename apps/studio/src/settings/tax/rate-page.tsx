import { dayOf } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import {
  Button,
  CheckField,
  DateField,
  FieldRow,
  Form,
  Loaded,
  MoneyField,
  NumberField,
  Page,
  RadioField,
  Section,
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
import { NotFound } from "../../shell/not-found.tsx";
import { useSite } from "../../shell/site.ts";
import { placeId, taxPlacesQuery, type TaxKind, type TaxPlace, type TaxRate } from "./data.ts";
import { useRateText } from "./rate-text.ts";
import { words } from "./words.ts";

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
      <div className="grid max-w-3xl gap-8">
        {kind && <Rates kind={kind} />}
        {kind ? (
          <Section title={kind.now ? text.newRate : text.firstRate} description={text.newRateWhy}>
            <RateForm place={place} kind={kind} />
          </Section>
        ) : (
          <RateForm place={place} />
        )}
      </div>
    </Page>
  );
}

function Rates({ kind }: { kind: TaxKind }) {
  const text = useWords(words);
  const { day } = useFormat();
  const { rate, whose } = useRateText();
  const { now, later } = kind;
  if (!now && !later.length) return null;
  return (
    <ul className="border-border divide-border divide-y border-y">
      {now && (
        <OneRate title={rate(now)} detail={`${text.now}. ${whose(now)}`} rate={now} kind={kind} />
      )}
      {later.map((one) => (
        <OneRate
          key={one.id}
          title={rate(one)}
          detail={`${text.later}. ${text.from} ${day(one.from ?? "")}`}
          rate={one}
          kind={kind}
        />
      ))}
    </ul>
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
    if (rate !== kind.now) return text.backToBefore;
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
            if (rate === kind.now && !kind.pakshis && !kind.later.length)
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
  lower: number | null;
}

function RateForm({ place, kind }: RatesPageProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const { shop, timeZone } = useSite();
  const currency = shop?.currency ?? "";
  const [today] = useState(() => dayOf(Date.now(), timeZone));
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
      limit: lower && lower.upTo.$money[1] === currency ? lower.upTo.$money[0] : null,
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
              ? { upTo: wireMoney(values.limit ?? 0, currency), parts: partsWith(values.lower) }
              : null,
        });
        await client.invalidateQueries({ queryKey: taxPlacesQuery.queryKey });
        await client.invalidateQueries({ queryKey: ["attention.list"] });
      }),
  });
  const { values, change } = form;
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
              <NumberField label={text.percent} {...form.field("percent")} {...rateField} />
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
            <CheckField label={text.hasLimit} {...form.field("hasLimit")} />
            {values.hasLimit && (
              <FieldRow>
                <NumberField label={text.lower} {...form.field("lower")} {...rateField} />
                <MoneyField
                  label={text.limit}
                  hint={text.limitHint}
                  currency={currency}
                  {...form.field("limit")}
                  isRequired
                />
              </FieldRow>
            )}
          </>
        )}
        <DateField label={text.from} {...form.field("from")} />
      </Form>
    </div>
  );
}
