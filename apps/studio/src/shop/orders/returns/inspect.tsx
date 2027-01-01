import { nameOfThing } from "@repo/definition/values";
import {
  FieldRow,
  NumberField,
  RadioField,
  Section,
  SelectField,
  StepForm,
  toast,
  useForm,
  type Choice,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ask, type Question } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useSettled } from "../../../mutations/use-recorded.ts";
import { useCan } from "../../../shell/me.ts";
import type { Order } from "../../data.ts";
import { useThings } from "../../things.ts";
import type { Parcel } from "../parcel-list.tsx";
import { revisionWords } from "../revision-words.ts";
import { useOrderCall, type OrderDecision } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { words as orderWords } from "../words.ts";
import { toInspect, useOptions } from "./options.ts";
import { words } from "./words.ts";

type Counts = { received: number; aside: number };
type Action = "later" | "refund" | "exchange" | "replace" | "report";
type Inspection = { location: string; counts: Record<string, Counts>; next: Action | null };

/** An inspection as staff sent it, for a retry after they went to another step. */
export interface Inspected {
  readonly values: Inspection;
  readonly revision: number;
}

interface Props {
  order: Order;
  parcel: Parcel;
  request?: string;
  from: Question<"orders.inspect_return">["from"];
  deciding: OrderDecision<Inspected>;
}

const recorded = (parcel: Parcel) => parcel.state === "back" && !parcel.isUnseen;

export function Inspect({ order, parcel, from, request, deciding }: Props) {
  const text = useWords(words);
  const labels = useWords(orderWords);
  const { changed } = useWords(revisionWords);
  const describe = useThings();
  const navigate = useNavigate();
  const call = useOrderCall();
  const can = useCan();
  const { replace, canRefund, canExchange } = useOptions(order);
  const carrier = from === "carrier";
  const report = carrier && can("orders.fulfil");
  const settled = useSettled();
  const [before] = useState(() => deciding.interrupted);
  const client = useQueryClient();
  const revision = useRef(before?.revision ?? order.revision);
  const [items] = useState(() =>
    toInspect(order, parcel, !carrier).map(({ line, quantity, unfit }) => ({
      line,
      quantity,
      received: carrier ? quantity : 0,
      aside: recorded(parcel) ? unfit : 0,
    })),
  );
  const choices: Choice<Action>[] = [];
  if (carrier && replace) choices.push({ value: "replace", label: text.replacement });
  if (can("orders.edit")) {
    if (canRefund(from)) choices.push({ value: "refund", label: text.refund });
    if (canExchange(from)) choices.push({ value: "exchange", label: text.exchange });
    choices.push({ value: "later", label: carrier ? text.close : text.later });
  }
  if (report) choices.push({ value: "report", label: text.report });

  const thingsIn = ({ counts }: Inspection) =>
    items.flatMap(({ line: { id: line } }) => {
      const { received, aside } = counts[line] ?? { received: 0, aside: 0 };
      return [
        { line, quantity: received - aside, restock: true },
        { line, quantity: aside, restock: false },
      ].filter(({ quantity }) => quantity > 0);
    });
  const form = useForm<Inspection>({
    saved: before?.values ?? {
      location: "main",
      counts: Object.fromEntries(
        items.map(({ line, received, aside }) => [line.id, { received, aside }]),
      ),
      next: choices.length === 1 ? (choices[0]?.value ?? null) : null,
    },
    required: ["next"],
    check: (values) => ({ counts: thingsIn(values).length ? undefined : labels.nothing }),
    save: async (values) => {
      const { id } = order;
      const params = { order: nameOf(order) };
      const number = parcel.number;
      const things = thingsIn(values);
      const { next } = values;
      const matches = (one: Parcel) =>
        recorded(one) &&
        one.decided === null &&
        one.things.length === items.length &&
        one.things.every(
          ({ line, quantity, unfit }) =>
            values.counts[line]?.received === quantity && values.counts[line]?.aside === unfit,
        );
      const isInterrupted = deciding.interrupted !== undefined;
      // An inspection without an answer may have changed the order, so it goes again as it was. Only a
      // new report can tell what the Runtime makes of another one.
      const isRetry = isInterrupted && next !== "report" && next !== "replace";
      if (report && !isInterrupted && order.revision !== revision.current)
        return { problem: changed };
      if (report && !isRetry && (isInterrupted || !matches(parcel))) {
        const unfit = things
          .filter(({ restock }) => !restock)
          .map(({ line, quantity }) => ({ line, quantity }));
        try {
          await call("orders.report", { id, parcel: number, state: "back", unfit });
        } finally {
          // The report can change the revision even if its reply never arrives.
          const current = await client.query({ ...ask("orders.get", params), staleTime: Infinity });
          const saved = current.parcels.find((one) => one.id === parcel.id);
          if (saved && matches(saved)) revision.current = current.revision;
        }
      }
      if (next === "replace" || next === "report") {
        if (!deciding.isShown()) return undefined;
        if (next === "report") toast.success(text.reported);
        await navigate(
          next === "report"
            ? { to: "/orders/$order", params, replace: true }
            : {
                to: "/orders/$order/returns",
                params,
                search: { step: next, parcel: number },
                replace: true,
              },
        );
        return undefined;
      }
      return deciding.run(
        (decision) =>
          decision.send(
            "orders.inspect_return",
            (once) => ({
              id,
              once,
              revision: revision.current,
              parcel: number,
              ...(request && { request }),
              ...(!carrier && { location: values.location }),
              from,
              things,
            }),
            { values, revision: revision.current },
          ),
        async (outcome) => {
          if (outcome.status !== "saved" && outcome.status !== "saved_earlier")
            return settled(outcome);
          if (!deciding.isShown()) return undefined;
          if (outcome.status === "saved_earlier") toast.warning(outcome.refusal.message);
          else if (next === "refund" || next === "exchange") {
            await navigate({
              to: "/orders/$order/returns",
              params,
              search: { step: next, inspection: outcome.value.id },
              replace: true,
            });
            return undefined;
          } else toast.success(text.saved);
          await navigate({ to: "/orders/$order", params, replace: true });
          return undefined;
        },
      );
    },
  });
  const { counts, next } = form.values;
  const things = thingsIn(form.values);
  const total = (saleable: boolean) =>
    things.reduce((count, one) => count + (one.restock === saleable ? one.quantity : 0), 0);
  const stays = order.lines.flatMap((line) => {
    const quantity =
      (request ? (items.find((item) => item.line.id === line.id)?.quantity ?? 0) : line.withBuyer) -
      (counts[line.id]?.received ?? 0);
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  return (
    <Section title={text.parcel(parcel.number)} description={parcel.tracking ?? undefined}>
      <StepForm form={form} submit={next === "replace" ? text.replacement : text.save}>
        <ul className="divide-border border-border divide-y border-y">
          {items.map(({ line, quantity }, index) => {
            const name = nameOfThing(line);
            const { received, aside } = counts[line.id] ?? { received: 0, aside: 0 };
            const change = (value: Counts) =>
              form.change("counts", { ...counts, [line.id]: value });
            const error = index === 0 ? form.field("counts").error : undefined;
            const disabled = carrier && !report;
            return (
              <li
                key={line.id}
                className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]"
              >
                <div className="flex items-center gap-3">
                  {line.image && (
                    <img
                      alt=""
                      src={line.image.$image.url}
                      className="rounded-ui size-12 object-cover"
                    />
                  )}
                  <div className="wrap-anywhere">
                    <strong>
                      {quantity > 1 && `${quantity} × `}
                      {name}
                    </strong>
                    {line.sku && <p className="text-muted-foreground">{line.sku}</p>}
                  </div>
                </div>
                {quantity === 1 ? (
                  <SelectField
                    label={`${text.condition} · ${name}`}
                    isLabelHidden
                    isDisabled={disabled}
                    error={error}
                    choices={[
                      ...(!carrier ? [{ value: "missing", label: text.missing }] : []),
                      { value: "good", label: text.restock },
                      { value: "damaged", label: text.damaged },
                    ]}
                    value={!received ? "missing" : aside ? "damaged" : "good"}
                    onChange={(value) =>
                      change({
                        received: value === "missing" ? 0 : 1,
                        aside: value === "damaged" ? 1 : 0,
                      })
                    }
                  />
                ) : (
                  <FieldRow>
                    {!carrier && (
                      <NumberField
                        hasSteps
                        label={`${text.received} · ${name}`}
                        min={0}
                        max={quantity}
                        value={received}
                        error={error}
                        onChange={(value) =>
                          change({ received: value ?? 0, aside: Math.min(value ?? 0, aside) })
                        }
                      />
                    )}
                    <NumberField
                      hasSteps
                      label={`${text.aside} · ${name}`}
                      isDisabled={disabled}
                      min={0}
                      max={received}
                      value={aside}
                      onChange={(value) => change({ received, aside: value ?? 0 })}
                    />
                  </FieldRow>
                )}
              </li>
            );
          })}
        </ul>
        {!carrier && order.receivingLocations && (
          <SelectField
            label={text.location}
            choices={order.receivingLocations.map(({ id, name }) => ({ value: id, label: name }))}
            {...form.field("location")}
            onChange={(value) => {
              if (value) form.change("location", value);
            }}
          />
        )}
        {!carrier && stays.length > 0 && (
          <p>
            {request ? text.outstanding : text.left} · {describe(stays)}
          </p>
        )}
        {choices.length > 1 && (
          <RadioField label={text.next} choices={choices} {...form.field("next")} />
        )}
        <div aria-live="polite">
          {carrier && (next === "replace" || next === "report" || !next) ? (
            <p>{text.reportedHelp}</p>
          ) : (
            <>
              {carrier && <p>{text.close}</p>}
              <strong>{text.stock(total(true), total(false))}</strong>
            </>
          )}
          <p className="text-muted-foreground">{text.noMoney}</p>
        </div>
      </StepForm>
    </Section>
  );
}
