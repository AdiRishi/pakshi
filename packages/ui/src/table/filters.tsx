import { moneyText } from "@repo/definition/values";
import { Button as BaseButton } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { ListFilter, X } from "lucide-react";

import { useUi, type UiSettings } from "../app/context.ts";
import { ChecksField, SelectField, type Choice } from "../form/choice-field.tsx";
import { DateRangeField } from "../form/date-field.tsx";
import { FieldRow } from "../form/form.tsx";
import { isSame } from "../form/is-same.ts";
import { MoneyField, NumberField } from "../form/number-field.tsx";
import { PickSeveralField } from "../form/pick-field.tsx";
import type { Filter, FilterValue, ListView, Sort } from "./view.ts";

interface FilterFieldProps {
  filter: Filter;
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}

function FilterField({ filter, value, onChange }: FilterFieldProps) {
  const { texts } = useUi();
  const { label } = filter;
  if (filter.kind === "choice") {
    return (
      <ChecksField
        label={label}
        choices={filter.choices}
        value={value && "choices" in value ? value.choices : []}
        onChange={(choices) => onChange(choices.length ? { choices } : undefined)}
      />
    );
  }
  if (filter.kind === "pick") {
    return (
      <PickSeveralField
        label={label}
        search={filter.search}
        value={value && "picked" in value ? value.picked : []}
        onChange={(picked) => onChange(picked.length ? { picked } : undefined)}
      />
    );
  }
  if (filter.kind === "days") {
    return (
      <DateRangeField
        label={label}
        presets={filter.presets}
        value={value && "days" in value ? value.days : null}
        onChange={(days) => onChange(days ? { days } : undefined)}
      />
    );
  }
  const { from, to } = value && "from" in value ? value : { from: null, to: null };
  const bound = (name: "from" | "to") => ({
    label: name === "from" ? texts.table.from(label) : texts.table.to(label),
    value: name === "from" ? from : to,
    onChange: (next: number | null) => {
      const range = { from, to, [name]: next };
      onChange(range.from === null && range.to === null ? undefined : range);
    },
  });
  return (
    <FieldRow>
      {filter.kind === "amount" ? (
        <>
          <MoneyField {...bound("from")} currency={filter.currency} />
          <MoneyField {...bound("to")} currency={filter.currency} />
        </>
      ) : (
        <>
          <NumberField {...bound("from")} unit={filter.unit} />
          <NumberField {...bound("to")} unit={filter.unit} />
        </>
      )}
    </FieldRow>
  );
}

/** What a filter lets through, such as "Express, Standard" or "From ₹500". */
function describe(filter: Filter, value: FilterValue, { language, texts }: UiSettings) {
  const either = new Intl.ListFormat(language, { type: "disjunction" });
  if ("picked" in value) return either.format(value.picked.map(({ label }) => label));
  if ("choices" in value) {
    const { choices } = value;
    const labels =
      filter.kind === "choice"
        ? filter.choices.filter((one) => choices.includes(one.value)).map(({ label }) => label)
        : choices;
    return either.format(labels);
  }
  if ("days" in value) {
    const [first, last] = value.days.map((day) => new Date(`${day}T00:00:00Z`));
    return first && last
      ? new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" }).formatRange(
          first,
          last,
        )
      : "";
  }
  const write = (number: number) =>
    filter.kind === "amount"
      ? moneyText(number, filter.currency, language)
      : number.toLocaleString(language);
  const { from, to } = value;
  if (from === null) return to === null ? "" : texts.table.atMost(write(to));
  return to === null ? texts.table.atLeast(write(from)) : `${write(from)} – ${write(to)}`;
}

interface FiltersProps {
  filters: readonly Filter[];
  /** What the list can be sorted by. A phone shows no heads of columns to press. */
  sorts: readonly Choice[];
  /** What the saved view narrows by itself. Its name says that already. */
  known: ListView["filters"];
  view: ListView;
  onView: (view: ListView) => void;
}

export function Filters({ filters, sorts, known, view, onView }: FiltersProps) {
  const settings = useUi();
  const { texts } = settings;
  const change = (name: string, value: FilterValue | undefined) => {
    const { [name]: _, ...others } = view.filters;
    onView({ ...view, filters: value ? { ...others, [name]: value } : others });
  };
  const sort = (next: Partial<Sort>) =>
    onView({ ...view, sort: { by: "", isDescending: false, ...view.sort, ...next } });
  return (
    <>
      <Popover presentation="auto">
        <PopoverTrigger>
          <ListFilter aria-hidden />
          {texts.table.filter}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-88 max-w-none gap-4">
          <PopoverTitle className="sr-only">{texts.table.filter}</PopoverTitle>
          {filters.map((filter) => (
            <FilterField
              key={filter.name}
              filter={filter}
              value={view.filters[filter.name]}
              onChange={(value) => change(filter.name, value)}
            />
          ))}
          {sorts.length > 0 && (
            <FieldRow>
              <SelectField
                label={texts.table.sortBy}
                choices={sorts}
                value={view.sort?.by ?? null}
                onChange={(by) => by !== null && sort({ by })}
              />
              <SelectField
                label={texts.table.direction}
                choices={[
                  { value: "up", label: texts.table.ascending },
                  { value: "down", label: texts.table.descending },
                ]}
                value={view.sort ? (view.sort.isDescending ? "down" : "up") : null}
                isDisabled={!view.sort}
                onChange={(direction) => sort({ isDescending: direction === "down" })}
              />
            </FieldRow>
          )}
        </PopoverContent>
      </Popover>
      {filters.map((filter) => {
        const value = view.filters[filter.name];
        if (!value || isSame(value, known[filter.name])) return null;
        const what = `${filter.label}: ${describe(filter, value, settings)}`;
        return (
          <BaseButton
            key={filter.name}
            data-variant="chip"
            aria-label={texts.table.removeFilter(what)}
            onClick={() => change(filter.name, undefined)}
          >
            <span className="max-w-64 truncate">{what}</span>
            <X aria-hidden />
          </BaseButton>
        );
      })}
    </>
  );
}
