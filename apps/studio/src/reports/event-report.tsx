import {
  Button,
  FormDialog,
  GroupField,
  NumberField,
  SelectField,
  TextField,
  useForm,
} from "@repo/ui";

import type { Answer, Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./explore-words.ts";

export type Query = Question<"visits.explore">["query"];
export type Card = Query["cards"][number];
type Counts = Extract<Card, { kind: "counts" }>;
type Match = Counts["match"];
type By = Counts["by"];
type Name = NonNullable<Match["event"]>;
type Text = typeof words.en;

export const counts: Counts = { kind: "counts", by: "event", match: {} };
const view = { event: "page.view" } as const;
const sale = { event: "order.paid" } as const;
const initial = {
  counts,
  funnel: { kind: "funnel", steps: [view, sale] },
  attribution: { kind: "attribution", match: sale, by: "campaign" },
  journeys: { kind: "journeys", start: view },
  retention: { kind: "retention", start: view, returning: view, days: 7 },
} satisfies Record<Card["kind"], Card>;

const standard = [
  "page.view",
  "button.click",
  "link.click",
  "form.submitted",
  "account.signed_in",
  "order.paid",
] as const;
const dimensions = [
  "event",
  "day",
  "page",
  "name",
  "campaign",
  "referrer",
  "country",
  "currency",
] as const;
const kinds = ["counts", "funnel", "journeys", "attribution", "retention"] as const;

export function dimension(text: Text, by: By) {
  const field = dimensions.find((name) => name === by);
  return field ? text.dimensions[field] : text.property(by.slice("property.".length));
}

function matches(card: Card) {
  switch (card.kind) {
    case "funnel":
      return card.steps;
    case "retention":
      return [card.start, card.returning];
    case "journeys":
      return [card.start];
    default:
      return [card.match];
  }
}

export function titleOf(text: Text, card: Card) {
  const steps = matches(card).map(({ event, filter }) =>
    [event ?? text.all, filter && dimension(text, filter.by) + " = " + filter.value]
      .filter(Boolean)
      .join(" · "),
  );
  if (card.kind === "retention") steps.splice(1, 0, text.after(card.days));
  if (card.kind === "funnel") return text.funnelTitle;
  if (card.kind === "journeys") return text.kinds.journeys + " · " + steps[0];
  return [steps.join(" → "), "by" in card && dimension(text, card.by)].filter(Boolean).join(" · ");
}

interface Props {
  card: Card;
  title: string;
  catalogue: Answer<"visits.dashboards">;
  result: Answer<"visits.explore"> | undefined;
  apply: (card: Card) => void;
  close: () => void;
}

export function EditReport({ card: original, title, catalogue, result, apply, close }: Props) {
  const text = useWords(words);
  const form = useForm({
    saved: { card: original },
    check: ({ card }) => ({
      card: matches(card).some(({ filter }) => filter && !filter.value)
        ? text.missingValue
        : undefined,
    }),
    save: async ({ card }) => {
      apply(card);
      close();
    },
  });
  const { card } = form.values;
  const update = (next: Card) => form.change("card", next);
  const events = new Set<Name>(standard);
  const groups = new Set<By>(dimensions);
  for (const [name, properties] of Object.entries(catalogue.events)) {
    events.add(`custom.${name}`);
    for (const key of Object.keys(properties)) groups.add(`property.${key}`);
  }
  if (result?.series) {
    for (const name of result.events) events.add(name);
    for (const key of result.properties) groups.add(`property.${key}`);
  }
  for (const { event, filter } of matches(original)) {
    if (event) events.add(event);
    if (filter) groups.add(filter.by);
  }
  if ("by" in original) groups.add(original.by);
  const choices = [...groups].map((value) => ({ value, label: dimension(text, value) }));
  function selector(label: string, match: Match, change: (match: Match) => void) {
    const { event, filter } = match;
    const key = filter?.by;
    const allowed =
      event?.startsWith("custom.") && key?.startsWith("property.")
        ? catalogue.events[event.slice("custom.".length)]?.[key.slice("property.".length)]
        : undefined;
    return (
      <div key={label} className="grid items-start gap-3 sm:grid-cols-2">
        <SelectField
          label={label}
          choices={[...events].map((value) => ({ value, label: value }))}
          none={text.all}
          value={event ?? null}
          onChange={(next) => change({ ...(next && { event: next }), ...(filter && { filter }) })}
        />
        <SelectField
          label={label === text.event ? text.filter : label + " · " + text.filter}
          choices={choices}
          none={text.none}
          value={key ?? null}
          onChange={(by) =>
            change({ ...(event && { event }), ...(by && { filter: { by, value: "" } }) })
          }
        />
        {filter && (
          <div className="sm:col-span-2">
            <TextField
              label={label === text.event ? text.exact : label + " · " + text.exact}
              value={filter.value}
              isRequired
              hint={Array.isArray(allowed) ? allowed.join(", ") : undefined}
              maxLength={2000}
              onChange={(value) => change({ ...match, filter: { ...filter, value } })}
            />
          </div>
        )}
      </div>
    );
  }
  return (
    <FormDialog isOpen form={form} onOpenChange={close} title={title} submit={text.apply}>
      <SelectField
        label={text.type}
        choices={kinds.map((value) => ({ value, label: text.kinds[value] }))}
        value={card.kind}
        onChange={(kind) => {
          if (kind && kind !== card.kind) update(initial[kind]);
        }}
        hint={text.hints[card.kind]}
      />
      <GroupField label={text.kinds[card.kind]} error={form.field("card").error}>
        {"match" in card && selector(text.event, card.match, (match) => update({ ...card, match }))}
        {"start" in card && selector(text.start, card.start, (start) => update({ ...card, start }))}
        {card.kind === "counts" && (
          <SelectField
            label={text.group}
            choices={choices}
            value={card.by}
            onChange={(by) => {
              if (by) update({ ...card, by });
            }}
          />
        )}
        {card.kind === "attribution" && (
          <SelectField
            label={text.group}
            choices={(["campaign", "referrer"] as const).map((value) => ({
              value,
              label: text.dimensions[value],
            }))}
            value={card.by}
            onChange={(by) => {
              if (by) update({ ...card, by });
            }}
          />
        )}
        {card.kind === "funnel" && (
          <>
            {card.steps.map((step, i) =>
              selector(text.step(i + 1), step, (next) =>
                update({ ...card, steps: card.steps.with(i, next) }),
              ),
            )}
            <div className="flex flex-wrap gap-2">
              {card.steps.length < 6 && (
                <Button
                  label={text.another}
                  onAction={() => update({ ...card, steps: [...card.steps, {}] })}
                />
              )}
              {card.steps.length > 2 && (
                <Button
                  label={text.fewer}
                  variant="quiet"
                  onAction={() => update({ ...card, steps: card.steps.slice(0, -1) })}
                />
              )}
            </div>
          </>
        )}
        {card.kind === "retention" && (
          <>
            {selector(text.returning, card.returning, (returning) =>
              update({ ...card, returning }),
            )}
            <NumberField
              label={text.days}
              min={1}
              max={90}
              hasSteps
              value={card.days}
              onChange={(days) => {
                if (days !== null) update({ ...card, days });
              }}
            />
          </>
        )}
      </GroupField>
    </FormDialog>
  );
}
