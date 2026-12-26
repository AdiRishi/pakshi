import { Field, frameOf, type FieldProps } from "./field.tsx";
import { SearchSelect } from "./search-select.tsx";

/** Such as "Asia/Kolkata", which people look for by their city. */
const zones = Intl.supportedValuesOf("timeZone").map((value) => ({
  value,
  label: value.replaceAll("_", " "),
}));

/** The time zone of a business. */
export const TimeZoneField = (field: FieldProps<string>) => (
  <Field {...frameOf(field)}>
    <SearchSelect
      value={field.value || null}
      onChange={field.onChange}
      choices={
        // A browser and a server can have two names for one zone.
        zones.some(({ value }) => value === field.value) || !field.value
          ? zones
          : [{ value: field.value, label: field.value }, ...zones]
      }
      isRequired={field.isRequired ?? false}
    />
  </Field>
);
