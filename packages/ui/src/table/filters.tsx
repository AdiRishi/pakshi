import { moneyText, numberText } from "@repo/definition/values";
import { Button as BaseButton } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { ListFilter, X } from "lucide-react";
import { useState } from "react";

import { useUi, type UiSettings } from "../app/context.ts";
import { ChecksField, SelectField, type Choice } from "../form/choice-field.tsx";
import { DateField } from "../form/date-field.tsx";
import { FieldRow } from "../form/form.tsx";
import { isSame } from "../form/is-same.ts";
import { MoneyField, NumberField } from "../form/number-field.tsx";
import { PickField, PickSeveralField } from "../form/pick-field.tsx";
import type { Filter, FilterValue, ListView, OpenDays, Sort } from "./view.ts";

interface FilterFieldProps {
  filter: Filter;
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}

const choicesOf = ({ choices, alone }: Filter & { readonly kind: "choice" }) =>
  alone ? [...choices, alone] : choices;

function FilterField({ filter, value, onChange }: FilterFieldProps) {
  const { texts } = useUi();
  const { label } = filter;
  if (filter.kind === "choice") {
    const all = choicesOf(filter);
    const chosen = value && "choices" in value ? value.choices : [];
    if (filter.takesOne) {
      // The empty value of a choice is not the empty value of the field.
      const items = all.map((one, at) => ({ value: String(at), label: one.label }));
      const at = all.findIndex((one) => one.value === chosen[0]);
      return (
        <SelectField
          label={label}
          none={texts.table.all}
          choices={items}
          value={at < 0 ? null : String(at)}
          onChange={(next) => {
            const one = next === null ? undefined : all[Number(next)];
            onChange(one && { choices: [one.value] });
          }}
        />
      );
    }
    const alone = filter.alone?.value;
    return (
      <ChecksField
        label={label}
        choices={all}
        value={chosen}
        onChange={(next) => {
          const isNew = alone !== undefined && next.includes(alone) && !chosen.includes(alone);
          const choices = isNew ? [alone] : next.filter((one) => next.length < 2 || one !== alone);
          onChange(choices.length ? { choices } : undefined);
        }}
      />
    );
  }
  if (filter.kind === "pick") {
    const picked = value && "picked" in value ? value.picked : [];
    if (filter.takesOne) {
      return (
        <PickField
          label={label}
          search={filter.search}
          value={picked[0] ?? null}
          onChange={(one) => onChange(one ? { picked: [one] } : undefined)}
        />
      );
    }
    return (
      <PickSeveralField
        label={label}
        search={filter.search}
        value={picked}
        onChange={(next) => onChange(next.length ? { picked: next } : undefined)}
      />
    );
  }
  if (filter.kind === "days") {
    return (
      <DaysFilter label={label} presets={filter.presets ?? []} value={value} onChange={onChange} />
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
          <NumberField {...bound("from")} unit={filter.unit} decimals={filter.decimals} />
          <NumberField {...bound("to")} unit={filter.unit} decimals={filter.decimals} />
        </>
      )}
    </FieldRow>
  );
}

interface DaysFilterProps {
  label: string;
  presets: readonly Choice[];
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}

const otherDays = "other";

/** The days that people ask for often, and any others from one day or until another. */
function DaysFilter({ label, presets, value, onChange }: DaysFilterProps) {
  const { texts } = useUi();
  const [isOther, setIsOther] = useState(false);
  const hasDays = value !== undefined && "days" in value;
  const isOpen = isOther || hasDays;
  const [first, last] = hasDays ? value.days : [null, null];
  const change = (days: OpenDays) => onChange(days[0] || days[1] ? { days } : undefined);
  return (
    <>
      <SelectField
        label={label}
        none={texts.table.all}
        choices={[...presets, { value: otherDays, label: texts.table.otherDays }]}
        value={isOpen ? otherDays : value && "period" in value ? value.period : null}
        onChange={(next) => {
          setIsOther(next === otherDays);
          if (next !== otherDays) onChange(next === null ? undefined : { period: next });
        }}
      />
      {isOpen && (
        <FieldRow>
          <DateField
            label={texts.table.from(label)}
            value={first}
            {...(last !== null && { max: last })}
            onChange={(day) => change([day, last])}
          />
          <DateField
            label={texts.table.to(label)}
            value={last}
            {...(first !== null && { min: first })}
            onChange={(day) => change([first, day])}
          />
        </FieldRow>
      )}
    </>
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
        ? choicesOf(filter)
            .filter((one) => choices.includes(one.value))
            .map(({ label }) => label)
        : choices;
    return either.format(labels);
  }
  if ("period" in value) {
    const presets = filter.kind === "days" ? filter.presets : [];
    return presets?.find((one) => one.value === value.period)?.label ?? "";
  }
  if ("days" in value) {
    const format = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" });
    const [first, last] = value.days.map((day) => day && new Date(`${day}T00:00:00Z`));
    if (first && last) return format.formatRange(first, last);
    if (first) return texts.table.atLeast(format.format(first));
    return last ? texts.table.atMost(format.format(last)) : "";
  }
  const write = (number: number) =>
    filter.kind === "amount"
      ? moneyText(number, filter.currency, language)
      : numberText(number, language, filter.kind === "number" ? filter.decimals : undefined);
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
