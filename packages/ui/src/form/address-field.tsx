import {
  type Place,
  type PlaceForm,
  type PlacePart,
  readPlace,
  regionsAt,
  tidyPostcode,
} from "@repo/addresses";
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";

import { useUi } from "../app/context.ts";
import { Failed } from "../page/states.tsx";
import { CountrySelect } from "./country-select.tsx";
import { Field, TheirChange, type FieldProps } from "./field.tsx";
import { FieldRow } from "./form.tsx";
import { SearchSelect } from "./search-select.tsx";
import { TextField } from "./text-field.tsx";
import { Unreadable } from "./unreadable.tsx";
import { usePlaceForm } from "./use-place-form.ts";

interface AddressFieldProps<Value extends Place> extends Omit<FieldProps<Value>, "isLabelHidden"> {
  /** Only these, such as where a shop delivers. With one of them, nobody is asked for the country. */
  countries?: readonly string[];
  /** What the server says about one part, such as `(part) => form.mistakeAt(`address.${part}`)`. */
  mistakeAt?: (part: keyof Place) => string | undefined;
}

/** The region that a postcode is in, or none if it can be in several and the chosen one isn't. */
function regionFor(form: PlaceForm, postcode: string, chosen: string) {
  const written = tidyPostcode(form, postcode);
  const [first, ...others] = written === null ? [] : regionsAt(form, written);
  if (!first) return chosen;
  if (!others.length) return first.code;
  return [first, ...others].some(({ code }) => code === chosen) ? chosen : "";
}

/**
 * An address with the parts that it has in its country, in their order and by their names there. The
 * postcode chooses the state. A form isn't sent while something is missing or can't be right. The
 * address is somebody else's, so the browser doesn't offer the one of whoever types.
 */
export function AddressField<Value extends Place>({
  label,
  hint,
  value,
  onChange,
  countries,
  mistakeAt,
  isRequired = false,
  isDisabled = false,
  error,
  onTakeTheirs,
}: AddressFieldProps<Value>) {
  const { texts } = useUi();
  const { country } = value;
  const { form, isReady, error: failure, retry } = usePlaceForm(country);
  const mistakes = form && isReady ? readPlace(form, value).mistakes : {};

  const fieldOf = (place: PlaceForm, part: PlacePart) => {
    const isNeeded = isRequired && place.needs.includes(part);
    const field = {
      label: place.labels[part],
      error: mistakeAt?.(part),
      isRequired: isNeeded,
    };
    // What isn't there is only a mistake where somebody has to fill it in.
    const unreadable = value[part] || isNeeded ? mistakes[part] : undefined;
    if (part === "region" && place.regions.length)
      return (
        <Field key={part} {...field}>
          <SearchSelect
            choices={place.regions.map(({ code, name }) => ({ value: code, label: name }))}
            value={value.region || null}
            onChange={(region) => onChange({ ...value, region })}
            isRequired={isNeeded}
          />
          {unreadable !== undefined && (
            <Unreadable isShown={value.region !== ""}>{unreadable}</Unreadable>
          )}
        </Field>
      );
    return (
      <TextField
        key={part}
        {...field}
        value={value[part]}
        onChange={(text) =>
          onChange({
            ...value,
            [part]: text,
            ...(part === "postcode" && { region: regionFor(place, text, value.region) }),
          })
        }
        unreadable={unreadable}
      />
    );
  };

  return (
    <FieldSet disabled={isDisabled}>
      <FieldLegend>{label}</FieldLegend>
      {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
      {error !== undefined && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <TheirChange onTakeTheirs={onTakeTheirs} />
      <FieldGroup>
        {countries?.length !== 1 && (
          <Field
            label={texts.address.country}
            error={mistakeAt?.("country")}
            isRequired={isRequired}
          >
            <CountrySelect
              value={country || null}
              countries={countries}
              onChange={(chosen) =>
                onChange({
                  ...value,
                  country: chosen,
                  line2: "",
                  city: "",
                  region: "",
                  postcode: "",
                })
              }
              isRequired={isRequired}
            />
            {isRequired && !country && (
              <Unreadable isShown={false}>{texts.form.missing}</Unreadable>
            )}
          </Field>
        )}
        {failure && <Failed error={failure} onRetry={retry} />}
        {!failure &&
          form?.rows.map((row) =>
            row.length === 1 ? (
              row.map((part) => fieldOf(form, part))
            ) : (
              <FieldRow key={row.join()}>{row.map((part) => fieldOf(form, part))}</FieldRow>
            ),
          )}
      </FieldGroup>
    </FieldSet>
  );
}
