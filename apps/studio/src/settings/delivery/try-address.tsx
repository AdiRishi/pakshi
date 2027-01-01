import type { Place } from "@repo/addresses";
import { wireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Mark,
  MoneyField,
  NumberField,
  Section,
  SelectField,
  TextField,
  useFormat,
  useUi,
} from "@repo/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { inMarket } from "../../shop/markets.ts";
import { useCalculatorIn } from "../tax/calculators.tsx";
import { type MarketDeliveries, placeFormQuery } from "./data.ts";
import { usePostageText } from "./postage-text.ts";
import { words } from "./words.ts";

type Tried = Answer<"shop.try_delivery">;
interface Values {
  readonly to: Place;
  readonly worth: number | null;
  readonly grams: number | null;
}
const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

/** Shows what a buyer at an address is offered, with the settings as they are saved now. */
export function TryAddress({ market }: { market: MarketDeliveries }) {
  const text = useWords(words);
  const countryName = useCountryName();
  const { currency, countries, deliveries } = market;
  const { explain } = useUi();
  const [values, setValues] = useState<Values>({
    to: { ...nowhere, country: countries[0] ?? "" },
    worth: null,
    grams: null,
  });
  const { to, worth, grams } = values;
  const [hasTried, setHasTried] = useState(false);
  const { data: place } = useQuery({ ...placeFormQuery(to.country), enabled: to.country !== "" });
  const hasCarrier = deliveries.some(({ carrier }) => carrier);
  const needsStreet = useCalculatorIn()(to.country) !== undefined || hasCarrier;
  const byWeight = hasCarrier || deliveries.some(({ price }) => price.by === "weight");
  const trial = useMutation({
    mutationFn: (amount: number) =>
      api.call("shop.try_delivery", {
        ...inMarket(market),
        to,
        grams,
        worth: wireMoney(amount, currency),
      }),
  });
  const { error } = trial;
  const isPostcode = error instanceof StaffRefusal && error.fields.includes("postcode");

  // An answer belongs to what the fields said.
  const change = (part: Partial<Values>) => {
    trial.reset();
    setValues({ ...values, ...part });
  };
  const write = (part: "line1" | "city" | "postcode") => ({
    value: to[part],
    onChange: (typed: string) => change({ to: { ...to, [part]: typed } }),
  });
  const tryIt = () => {
    setHasTried(true);
    if (worth !== null && !trial.isPending) trial.mutate(worth);
  };
  return (
    <Section title={text.tryTitle} description={text.tryWhy}>
      <form
        className="grid grid-cols-[minmax(0,1fr)] gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          tryIt();
        }}
      >
        {countries.length > 1 && (
          <SelectField
            label={text.country}
            choices={countries.map((value) => ({ value, label: countryName(value) }))}
            value={to.country}
            onChange={(country) => country && change({ to: { ...nowhere, country } })}
          />
        )}
        {place && needsStreet && (
          <>
            <TextField label={place.labels.line1} {...write("line1")} />
            <TextField label={place.labels.city} {...write("city")} />
          </>
        )}
        {place && place.regions.length > 0 && (
          <SelectField
            label={place.labels.region}
            none={text.notSaid}
            choices={place.regions.map(({ code, name }) => ({ value: code, label: name }))}
            value={to.region || null}
            onChange={(region) => change({ to: { ...to, region: region ?? "" } })}
          />
        )}
        {place?.postcode && (
          <TextField
            label={place.labels.postcode}
            {...write("postcode")}
            error={isPostcode ? error.message : undefined}
          />
        )}
        <MoneyField
          label={text.worth}
          hint={text.worthHint}
          currency={currency}
          value={worth}
          onChange={(next) => change({ worth: next })}
          error={hasTried && worth === null ? text.worthMissing : undefined}
          isRequired
        />
        {byWeight && (
          <NumberField
            label={text.weight}
            hint={text.weightHint}
            unit="g"
            min={1}
            value={grams}
            onChange={(next) => change({ grams: next })}
          />
        )}
        <div>
          <Button label={text.tryIt} isDisabled={trial.isPending} onAction={tryIt} />
        </div>
        <button type="submit" hidden aria-label={text.tryIt} />
      </form>
      <div aria-live="polite" aria-busy={trial.isPending}>
        {trial.isPending && <p className="text-muted-foreground">{text.trying}</p>}
        {error && !isPostcode && <p className="text-destructive">{explain(error)}</p>}
        {trial.data && <Outcome found={trial.data} market={market} />}
      </div>
    </Section>
  );
}

function Outcome({ found, market }: { found: Tried; market: MarketDeliveries }) {
  const text = useWords(words);
  const { money } = useFormat();
  const postageText = usePostageText();
  const [language] = useSite().languages;
  const nameOf = (id: string) =>
    market.deliveries.find((one) => one.id === id)?.name[language] ?? "";
  const untaxed = found.others.some(({ why }) => why === "no_tax");
  return (
    <div className="grid gap-4">
      {found.offered.length ? (
        <ul aria-label={text.offered} className="border-border divide-border divide-y border-y">
          {found.offered.map(({ id, price, postage, tax }) => (
            <li key={id} className="py-2.5">
              <p className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 font-medium wrap-anywhere">{nameOf(id)}</span>
                <span className="font-medium">
                  {price.$money[0] ? money(...price.$money) : text.free}
                </span>
              </p>
              {postage && (
                <p className="text-muted-foreground">
                  {postageText(postage.courier, price, postage.price)}
                </p>
              )}
              {tax && (
                <p className="text-muted-foreground">{text.taxInside(money(...tax.$money))}</p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          <Mark tone="bad">{text.nothingOffered}</Mark>
        </p>
      )}
      {found.others.length > 0 && (
        <div>
          <p className="font-medium">{text.notOffered}</p>
          <ul className="text-muted-foreground grid gap-1">
            {found.others.map(({ id, why }) => (
              <li key={id}>{`${nameOf(id)}: ${text.why[why]}`}</li>
            ))}
          </ul>
        </div>
      )}
      {untaxed && (
        <div>
          <Button label={text.openTax} link={<Link to="/settings/tax" />} />
        </div>
      )}
    </div>
  );
}
