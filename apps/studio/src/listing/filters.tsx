import { Popover } from "@base-ui/react/popover";
import { type FieldDefinition } from "@repo/definition";
import { dayText } from "@repo/definition/values";
import { wireDate, type Json } from "@repo/definition/wire";
import { ListFilter, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Segments } from "../components/choices.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { popupClass } from "../components/menu.tsx";
import { Select } from "../components/select.tsx";
import { nameOf, useDescribe } from "../fields/describe.ts";
import { readObject, readText } from "../fields/values.ts";
import { readMoment } from "../fields/values.ts";
import { fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useClock } from "../shell/site.ts";
import { mainFilter, type Usable } from "./main-filter.ts";
import type { ChangeView, ListView, Where } from "./view.ts";

const optionsOf = (field: FieldDefinition) => (field.kind === "select" ? field.options : []);

function put(where: Where | undefined, name: string, value: Json | undefined): Where | undefined {
  const { [name]: _, ...rest } = where ?? {};
  const next = value === undefined ? rest : { ...rest, [name]: value };
  return Object.keys(next).length ? next : undefined;
}

interface FilterProps {
  collection: Usable;
  view: ListView;
  onView: ChangeView;
}

/** No tab is chosen then. */
const several = "\u0000several";
/** Whether the tabs show it. They can only say one option, or all. */
const isTab = (value: Json | undefined) => value === undefined || readText(value) !== undefined;

interface MainFilterProps extends FilterProps {
  /** How many wait for staff in the whole list. */
  count?: number | undefined;
}

export function MainFilter({ collection, view, onView, count }: MainFilterProps) {
  const { t } = useTranslation();
  const main = mainFilter(collection);
  if (!main) return null;
  const [name, field] = main;
  const chosen = view.where?.[name];
  return (
    <Segments
      label={nameOf(name, field)}
      value={chosen === undefined ? "" : (readText(chosen) ?? several)}
      onChange={(value) => onView({ where: put(view.where, name, value || undefined) })}
      options={[
        { value: "", label: t("listing.all") },
        ...field.options.map((value) => ({
          value,
          label: value,
          count: collection.waiting?.[name] === value ? count || undefined : undefined,
        })),
      ]}
    />
  );
}

interface MoreFiltersProps extends FilterProps {
  /** Also the one that `MainFilter` has, for a list that doesn't show that. */
  hasMain?: boolean;
}

/** Everything else that the list can be narrowed down by, and what it is narrowed down by now. */
export function MoreFilters({ collection, view, onView, hasMain = false }: MoreFiltersProps) {
  const { t } = useTranslation();
  const main = hasMain ? undefined : mainFilter(collection)?.[0];
  const fields = Object.entries(collection.fields).filter(
    ([name, field]) =>
      name !== main &&
      collection.filters.includes(name) &&
      ["select", "boolean", "date", "datetime"].includes(field.kind),
  );
  const change = (name: string, value: Json | undefined) =>
    onView({ where: put(view.where, name, value) });
  const active = Object.entries(view.where ?? {}).flatMap(([name, value]) => {
    const field = collection.fields[name];
    return field && !(name === main && isTab(value)) ? [{ name, field, value }] : [];
  });
  if (!fields.length && !active.length) return null;
  return (
    <>
      <Popover.Root>
        <Popover.Trigger render={<Button icon={<ListFilter aria-hidden />} />}>
          {t("listing.filter")}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="z-50 outline-none"
          >
            <Popover.Popup
              aria-label={t("listing.filter")}
              className={`${popupClass} grid max-h-(--available-height) w-80 max-w-(--available-width) gap-4 overflow-y-auto p-4`}
            >
              {fields.map(([name, field]) => (
                <OneFilter
                  key={name}
                  name={name}
                  field={field}
                  value={view.where?.[name]}
                  onChange={(value) => change(name, value)}
                />
              ))}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {active.map(({ name, field, value }) => (
        <button
          key={name}
          type="button"
          onClick={() => change(name, undefined)}
          className="bg-accent-wash text-accent inline-flex h-11 items-center gap-1.5 rounded-lg px-3 lg:h-9"
        >
          <span className="sr-only">{t("listing.without")} </span>
          <Chosen name={name} field={field} value={value} />
          <X aria-hidden className="size-4" />
        </button>
      ))}
    </>
  );
}

function Chosen({ name, field, value }: { name: string; field: FieldDefinition; value: Json }) {
  const { t } = useTranslation();
  const clock = useClock();
  const describe = useDescribe();
  const label = nameOf(name, field);
  if (value === null) return t("listing.isEmpty", { field: label });
  // Nobody can tell from an ID what the list is about.
  if (field.kind === "reference") return label;
  const say = (one: Json) => describe(field, one, []);
  const is = (text: string) => t("listing.is", { field: label, value: text });
  const range = readMoment(value) === undefined ? readObject(value) : undefined;
  if (range && ("gte" in range || "lte" in range)) {
    const day = (one: Json | undefined) => {
      const time = readMoment(one);
      const text = time === undefined ? readText(one) : toLocalInput(time, clock).slice(0, 10);
      return text && dayText(text, clock.locale);
    };
    const [from, until] = [day(range.gte), day(range.lte)];
    if (from && until) return is(`${from} – ${until}`);
    return from
      ? t("listing.from", { field: label, day: from })
      : t("listing.until", { field: label, day: until });
  }
  if (range?.not === null) return t("listing.isFilled", { field: label });
  if (range?.not !== undefined) return t("listing.isNot", { field: label, value: say(range.not) });
  if (Array.isArray(range?.in)) return is(range.in.map(say).join(", "));
  if (range?.has !== undefined) return is(readText(range.has) ?? "");
  return range ? label : is(say(value));
}

interface OneFilterProps {
  name: string;
  field: FieldDefinition;
  value: Json | undefined;
  onChange: (value: Json | undefined) => void;
}

const empty = "\u0000empty";
const filled = "\u0000filled";

function OneFilter({ name, field, value, onChange }: OneFilterProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const label = nameOf(name, field);
  const isOptional = "optional" in field && field.optional === true;

  if (field.kind === "date" || field.kind === "datetime") {
    const range = readObject(value) ?? {};
    const isMoment = field.kind === "datetime";
    const dayIn = (one: Json | undefined) => {
      const time = readMoment(one);
      return time === undefined ? (readText(one) ?? "") : toLocalInput(time, clock).slice(0, 10);
    };
    const set = (end: "gte" | "lte", day: string) => {
      const { [end]: _, not: __, ...rest } = range;
      const time = isMoment
        ? fromLocalInput(`${day}T${end === "gte" ? "00:00" : "23:59"}`, clock)
        : undefined;
      const next = !day
        ? rest
        : { ...rest, [end]: time === undefined ? day : wireDate(new Date(time)) };
      onChange(Object.keys(next).length ? next : undefined);
    };
    return (
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-medium">{label}</legend>
        <div className="flex items-center gap-2">
          <input
            type="date"
            aria-label={t("listing.first")}
            value={dayIn(range.gte)}
            onChange={({ target }) => set("gte", target.value)}
            className={controlClass}
          />
          <span aria-hidden>–</span>
          <input
            type="date"
            aria-label={t("listing.last")}
            value={dayIn(range.lte)}
            onChange={({ target }) => set("lte", target.value)}
            className={controlClass}
          />
        </div>
        {isOptional && (
          <div className="flex gap-2">
            <Button
              variant={value === null ? "primary" : "quiet"}
              onClick={() => onChange(value === null ? undefined : null)}
            >
              {t("listing.empty")}
            </Button>
            <Button
              variant={"not" in range ? "primary" : "quiet"}
              onClick={() => onChange("not" in range ? undefined : { not: null })}
            >
              {t("listing.filled")}
            </Button>
          </div>
        )}
      </fieldset>
    );
  }

  const chosen =
    value === null
      ? empty
      : readObject(value)
        ? filled
        : field.kind === "boolean" && value !== undefined
          ? String(value === true)
          : (readText(field.kind === "select" && field.many ? readObject(value)?.has : value) ??
            "");
  return (
    <Field label={label}>
      {(control) => (
        <Select
          {...control}
          value={chosen}
          onChange={({ target }) => {
            if (target.value === "") onChange(undefined);
            else if (target.value === empty) onChange(null);
            else if (field.kind === "boolean") onChange(target.value === "true");
            else if (field.kind === "select" && field.many) onChange({ has: target.value });
            else onChange(target.value);
          }}
        >
          <option value="">{t("listing.all")}</option>
          {field.kind === "boolean" ? (
            <>
              <option value="true">{t("common.yes")}</option>
              <option value="false">{t("common.no")}</option>
            </>
          ) : (
            optionsOf(field).map((option) => <option key={option}>{option}</option>)
          )}
          {isOptional && <option value={empty}>{t("listing.empty")}</option>}
        </Select>
      )}
    </Field>
  );
}
