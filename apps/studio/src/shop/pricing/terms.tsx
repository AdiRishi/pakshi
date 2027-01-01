import { momentText } from "@repo/definition/time";
import { MomentField, SelectField, TextLink, useFormat, type FormField } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { fromLocalInput, timeZoneName, toMomentInput } from "../../format/clock.ts";
import { useWords } from "../../i18n/words.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { useClock, useSite } from "../../shell/site.ts";
import { useMarketName } from "../markets.ts";
import { groupsQuery, marketsQuery } from "./data.ts";
import { words } from "./words.ts";

interface Period {
  readonly from: number | null;
  readonly until: number | null;
}

/** Says for whom something is, and when. */
export function useTerms() {
  const text = useWords(words);
  const { number } = useFormat();
  const clock = useClock();
  const { data: groups } = useQuery(groupsQuery);
  const moment = (at: number) => momentText(at, clock);
  const groupOf = (id: string) => groups?.find((group) => group.id === id);
  return {
    isGone: (group: string | null) => group !== null && groups !== undefined && !groupOf(group),
    who: (group: string | null) => {
      if (group === null) return text.everyone;
      const found = groupOf(group);
      if (!found) return groups ? text.groupGone : "";
      return text.members(found.name, found.people, number(found.people));
    },
    nameOfGroup: (group: string | null) =>
      group === null ? text.everyone : (groupOf(group)?.name ?? (groups ? text.groupGone : "")),
    when: ({ from, until }: Period) => {
      if (from !== null && until !== null) return text.fromUntil(moment(from), moment(until));
      if (from !== null) return text.from(moment(from));
      return until === null ? text.always : text.until(moment(until));
    },
  };
}

/** Times as the form has them, which is what the clock of the site shows. */
export function useWallTime() {
  const clock = useClock();
  return {
    toField: (at: number | null) => (at === null ? null : toMomentInput(at, clock)),
    toTime: (shown: string | null) =>
      shown === null ? null : (fromLocalInput(shown, clock) ?? null),
  };
}

/** Every buyer, or a group of them. */
export function WhoField(field: FormField<string | null>) {
  const text = useWords(words);
  const mayOpen = useMayOpen();
  const { data: groups } = useQuery(groupsQuery);
  const { isGone, who } = useTerms();
  const { value } = field;
  if (groups?.length === 0 && value === null)
    return mayOpen("/people/groups") ? (
      <p className="text-muted-foreground">
        {text.noGroups} <TextLink link={<Link to="/people/groups" />}>{text.toGroups}</TextLink>
      </p>
    ) : null;
  return (
    <SelectField
      label={text.who}
      hint={value === null ? undefined : isGone(value) ? text.groupGoneWhy : text.whoWhy}
      none={text.everyone}
      choices={[
        ...(groups ?? []).map(({ id }) => ({ value: id, label: who(id) })),
        ...(value !== null && isGone(value) ? [{ value, label: text.groupGone }] : []),
      ]}
      {...field}
    />
  );
}

interface WhenFieldsProps {
  from: FormField<string | null>;
  until: FormField<string | null>;
}

export function WhenFields({ from, until }: WhenFieldsProps) {
  const text = useWords(words);
  const clock = useClock();
  const zone = timeZoneName(clock);
  const named = `${zone.charAt(0).toLocaleUpperCase(clock.locale)}${zone.slice(1)}`;
  return (
    <div className="grid items-start gap-5 sm:grid-cols-2">
      <MomentField label={text.starts} hint={text.startsWhy} {...from} />
      <MomentField label={text.ends} hint={text.endsWhy(named)} {...until} />
    </div>
  );
}

/** Only for a shop that sells in several markets. */
export function MarketField({ isNew, ...field }: FormField<string | null> & { isNew: boolean }) {
  const text = useWords(words);
  const marketName = useMarketName();
  const { data: markets = [] } = useQuery(marketsQuery);
  if (markets.length < 2) return null;
  return (
    <SelectField
      label={text.market}
      hint={isNew ? text.marketHint : undefined}
      isDisabled={!isNew}
      choices={markets.map((market) => ({
        value: market.id,
        label: `${marketName(market)}, ${market.currency}`,
      }))}
      {...field}
    />
  );
}

/** Gives a function for the currency of a market, which is that of the shop until they are there. */
export function useCurrencyOf() {
  const { shop } = useSite();
  const { data: markets } = useQuery(marketsQuery);
  return (id: string | null) =>
    markets?.find((market) => market.id === id)?.currency ?? shop?.currency ?? "";
}
