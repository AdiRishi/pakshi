import {
  Button,
  CountryField,
  FieldRow,
  Fields,
  MoneyField,
  SelectField,
  TextField,
  type FormField,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";

import { loadPlaceForm } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCountryName } from "../../shop/countries.ts";
import type { Collects } from "./data.ts";
import { words } from "./words.ts";

/** "US-WA" is Washington, and "FR" is all of France. */
const partsOf = (place: string) => ({ country: place.slice(0, 2), region: place.slice(3) });

interface CollectsFieldProps {
  field: FormField<readonly Collects[]>;
  /** Where the business is. */
  home: string;
  currency: string;
}

/** The places where a business is registered for the tax. */
export function CollectsField({ field, home, currency }: CollectsFieldProps) {
  const text = useWords(words);
  const { value: all, onChange } = field;
  return (
    <Fields title={text.collects} description={text.collectsWhy}>
      {field.error !== undefined && (
        <p role="alert" className="text-destructive">
          {field.error}
        </p>
      )}
      <ul className="border-border divide-border divide-y border-y">
        {all.map((one, index) => (
          // Two rows can be equal while somebody fills them in.
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className="py-4">
            <OnePlace
              place={one}
              home={home}
              currency={currency}
              onChange={(next) => onChange(all.map((old) => (old === one ? next : old)))}
              onRemove={() => onChange(all.filter((other) => other !== one))}
            />
          </li>
        ))}
      </ul>
      <div>
        <Button
          label={text.addPlace}
          icon={<Plus aria-hidden />}
          onAction={() =>
            onChange([
              ...all,
              {
                place: "",
                ratesOf: { country: "", region: "" },
                goodsUpTo: null,
                taxNumber: null,
              },
            ])
          }
        />
      </div>
    </Fields>
  );
}

interface OnePlaceProps extends Omit<CollectsFieldProps, "field"> {
  place: Collects;
  onChange: (place: Collects) => void;
  onRemove: () => void;
}

function OnePlace({ place, home, currency, onChange, onRemove }: OnePlaceProps) {
  const text = useWords(words);
  const countryName = useCountryName();
  const { country, region } = partsOf(place.place);
  const { data } = useQuery({
    queryKey: ["addresses", country],
    queryFn: () => loadPlaceForm(country),
    enabled: country !== "",
    staleTime: Infinity,
  });
  const regions = data?.regions ?? [];
  const isOwn = country === home || country === "";
  const hasOwnRates = !isOwn && place.ratesOf.country === home;
  const move = (to: string, inside: string) =>
    onChange({
      ...place,
      place: inside ? `${to}-${inside}` : to,
      ratesOf: { country: to, region: inside },
    });
  return (
    <div className="grid gap-4">
      <FieldRow>
        <CountryField
          label={text.country}
          value={country}
          onChange={(next) => move(next, "")}
          isRequired
        />
        {regions.length > 0 && (
          <SelectField
            label={text.region}
            none={text.wholeCountry}
            choices={regions.map(({ code, name }) => ({ value: code, label: name }))}
            value={region || null}
            onChange={(next) => move(country, next ?? "")}
          />
        )}
      </FieldRow>
      {!isOwn && (
        <>
          <SelectField
            label={text.rates}
            choices={[
              { value: "theirs", label: text.theirRates },
              { value: "own", label: text.ownRates(countryName(home)) },
            ]}
            value={hasOwnRates ? "own" : "theirs"}
            onChange={(rates) =>
              onChange({
                ...place,
                ratesOf: rates === "own" ? { country: home, region: "" } : { country, region },
              })
            }
          />
          <FieldRow>
            <MoneyField
              label={text.goodsUpTo}
              hint={text.goodsUpToHint}
              currency={currency}
              value={place.goodsUpTo}
              onChange={(goodsUpTo) => onChange({ ...place, goodsUpTo })}
            />
            <TextField
              label={text.numberThere}
              hint={text.numberThereHint}
              value={place.taxNumber ?? ""}
              onChange={(taxNumber) => onChange({ ...place, taxNumber: taxNumber || null })}
            />
          </FieldRow>
        </>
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
