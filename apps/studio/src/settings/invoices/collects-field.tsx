import { euCountries } from "@repo/addresses";
import {
  Button,
  CheckField,
  CountryField,
  FieldRow,
  Fields,
  RadioField,
  SelectField,
  TextField,
  type FormField,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";

import { loadPlaceForm } from "../../api.ts";
import { AmountField } from "../../fields/amount-field.tsx";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useCountryName } from "../../shop/countries.ts";
import type { Collects } from "./data.ts";
import {
  answerAt,
  changeRegistrations,
  everywhereIn,
  type Registrations,
} from "./registrations.ts";
import { words } from "./words.ts";

/** "US-WA" is Washington, and "FR" is all of France. */
const partsOf = (place: string) => ({ country: place.slice(0, 2), region: place.slice(3) });

interface CollectsFieldProps {
  field: FormField<Registrations>;
  answerError: string | undefined;
  /** Where the business is. */
  home: string;
  currencies: readonly string[];
  /** Pakshi knows no rate where the business is, so the shop can't begin to charge one by itself. */
  isUnknown: boolean;
}

/** The places where a business is registered for the tax. */
export function CollectsField({
  field,
  answerError,
  home,
  currencies,
  isUnknown,
}: CollectsFieldProps) {
  const text = useWords(words);
  const countryName = useCountryName();
  const { places, oneStopShop } = field.value;
  const change = (next: "yes" | "no" | readonly Collects[]) =>
    field.onChange(changeRegistrations(home, field.value, next));
  return (
    <Fields title={text.collects} description={text.collectsWhy}>
      <RadioField
        label={text.collectsAtHome(countryName(home))}
        choices={[
          { value: "yes", label: text.yes },
          { value: "no", label: text.no },
        ]}
        value={answerAt(home, field.value)}
        onChange={(choice) => {
          if (choice) change(choice);
        }}
        isRequired
        error={answerError}
      />
      {isUnknown && <p>{text.unknownRates(countryName(home))}</p>}
      {field.error !== undefined && (
        <p role="alert" className="text-destructive">
          {field.error}
        </p>
      )}
      <ul className="border-border divide-border divide-y border-y">
        {places.map((one, index) => (
          // Two rows can be equal while somebody fills them in.
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className="py-4">
            <OnePlace
              place={one}
              home={home}
              currencies={currencies}
              onChange={(next) => change(places.map((old) => (old === one ? next : old)))}
              onRemove={() => change(places.filter((other) => other !== one))}
            />
          </li>
        ))}
      </ul>
      <div>
        <Button
          label={text.addPlace}
          icon={<Plus aria-hidden />}
          onAction={() => change([...places, everywhereIn("")])}
        />
      </div>
      {euCountries.includes(home) && (
        <CheckField
          label={text.oneStopShop}
          hint={text.oneStopShopHint}
          value={oneStopShop}
          onChange={(checked) => field.onChange({ ...field.value, oneStopShop: checked })}
        />
      )}
    </Fields>
  );
}

interface OnePlaceProps extends Pick<CollectsFieldProps, "home" | "currencies"> {
  place: Collects;
  onChange: (place: Collects) => void;
  onRemove: () => void;
}

function OnePlace({ place, home, currencies, onChange, onRemove }: OnePlaceProps) {
  const text = useWords(words);
  const countryName = useCountryName();
  const seesAmounts = useCan()("payments.read");
  const { country, region } = partsOf(place.place);
  const { data } = useQuery({
    queryKey: ["addresses", country],
    queryFn: () => loadPlaceForm(country),
    enabled: country !== "",
    staleTime: Infinity,
  });
  const regions = data?.regions ?? [];
  const isOwn = country === home || country === "";
  const rateCountry = place.ratesOf.country;
  const otherRate = rateCountry !== country && rateCountry !== home;
  const hasDetails = place.goodsUpTo !== null || place.taxNumber !== null;
  return (
    <div className="grid gap-4">
      <FieldRow>
        <CountryField
          label={text.country}
          value={country}
          onChange={(next) => {
            if (next !== country) onChange(everywhereIn(next));
          }}
          isRequired
        />
        {regions.length > 0 && (
          <SelectField
            label={text.region}
            none={text.wholeCountry}
            choices={regions.map(({ code, name }) => ({ value: code, label: name }))}
            value={region || null}
            onChange={(next) => {
              const inside = next ?? "";
              if (inside === region) return;
              onChange({
                place: inside ? `${country}-${inside}` : country,
                ratesOf: rateCountry === country ? { country, region: inside } : place.ratesOf,
                goodsUpTo: null,
                taxNumber: null,
              });
            }}
          />
        )}
      </FieldRow>
      {country === "CA" && region === "" && (
        <p className="text-muted-foreground">{text.onlyFederal}</p>
      )}
      {(!isOwn || otherRate) && (
        <SelectField
          label={text.rates}
          choices={[
            { value: country, label: text.theirRates },
            ...(!isOwn ? [{ value: home, label: text.ownRates(countryName(home)) }] : []),
            ...(otherRate
              ? [{ value: rateCountry, label: text.ownRates(countryName(rateCountry)) }]
              : []),
          ]}
          value={rateCountry}
          onChange={(rates) => {
            if (rates && rates !== rateCountry)
              onChange({
                ...place,
                ratesOf: { country: rates, region: rates === country ? region : "" },
              });
          }}
        />
      )}
      {(!isOwn || hasDetails) && (
        <FieldRow>
          {seesAmounts && (
            <AmountField
              label={text.goodsUpTo}
              hint={text.goodsUpToHint}
              currencies={currencies}
              value={place.goodsUpTo}
              onChange={(goodsUpTo) => onChange({ ...place, goodsUpTo })}
            />
          )}
          <TextField
            label={text.numberThere}
            hint={text.numberThereHint}
            value={place.taxNumber ?? ""}
            onChange={(taxNumber) => onChange({ ...place, taxNumber: taxNumber || null })}
          />
        </FieldRow>
      )}
      <div className="-mx-3">
        <Button
          label={text.removePlace}
          about={country ? countryName(country) : text.addPlace}
          icon={<Trash2 aria-hidden />}
          variant="quiet"
          onAction={onRemove}
        />
      </div>
    </div>
  );
}
