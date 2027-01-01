import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import {
  Loaded,
  Notice,
  Section,
  SelectField,
  StepForm,
  TextField,
  toast,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../../../api.ts";
import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import { SecondStep } from "../../../money/second-step.tsx";
import type { Order } from "../../data.ts";
import { useThings } from "../../things.ts";
import type { Parcel } from "../parcel-list.tsx";
import type { OrderDecision } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import type { Funding, Inspection } from "./options.ts";
import { Amount, Approval, Split } from "./refund.tsx";
import { words } from "./words.ts";

interface ExchangeProps {
  order: Order;
  inspection: Inspection;
  funding: Funding;
  deciding: OrderDecision;
}

export function Exchange(props: ExchangeProps) {
  const { order, inspection } = props;
  const query = useQuery(
    ask("orders.exchange_choices", { id: order.id, inspection: inspection.id }),
  );
  return <Loaded from={query}>{(choices) => <Choices {...props} choices={choices} />}</Loaded>;
}

interface Selection {
  request: Question<"orders.review_exchange">;
  review: Answer<"orders.review_exchange">;
}

function Choices({
  order,
  inspection,
  funding,
  choices,
  deciding,
}: ExchangeProps & { choices: Answer<"orders.exchange_choices"> }) {
  const text = useWords(words);
  const money = useMoney();
  const { texts } = useUi();
  const navigate = useNavigate();
  const { run, settled } = deciding;
  const [connect, setConnect] = useState(false);
  const [selected, setSelected] = useState<Selection>();
  const form = useForm<{ items: Record<string, string | null> }>({
    saved: { items: {} },
    check: ({ items }) =>
      Object.fromEntries(
        choices
          .filter((one) => !items[one.line])
          .map(({ line }) => [`items.${line}`, texts.form.missing]),
      ),
    save: async ({ items }) => {
      const request = {
        id: order.id,
        inspection: inspection.id,
        items: choices.map(({ line }) => ({ line, variant: items[line] ?? "" })),
      };
      try {
        const review = await api.call("orders.review_exchange", request);
        setSelected({ request, review });
      } catch (error) {
        if (!(error instanceof StaffRefusal && error.code === "second_step")) throw error;
        setConnect(true);
      }
    },
  });
  if (choices.some(({ variants }) => !variants.length))
    return <Notice tone="waiting">{text.unavailable}</Notice>;
  if (!selected)
    return (
      <Section title={text.select}>
        {connect && <SecondStep onClose={() => setConnect(false)}>{null}</SecondStep>}
        <StepForm form={form} submit={text.reviewExchange}>
          {choices.map(({ line, quantity, variants }) => {
            const original = order.lines.find((one) => one.id === line);
            return (
              <SelectField
                key={line}
                label={`${quantity} × ${original ? nameOfThing(original) : text.originalValue}`}
                choices={variants.map((variant) => ({
                  value: variant.variant,
                  label: [nameOfThing(variant), variant.sku, money(variant.price)]
                    .filter(Boolean)
                    .join(" · "),
                }))}
                isRequired
                value={form.values.items[line] ?? null}
                error={form.mistakeAt(`items.${line}`)}
                onChange={(variant) =>
                  form.change("items", { ...form.values.items, [line]: variant })
                }
              />
            );
          })}
        </StepForm>
      </Section>
    );
  const { request, review } = selected;
  const { returned, replacement, difference, parts, seen } = review;
  const [amount, currency] = difference.$money;
  const consequence =
    amount > 0
      ? text.owes(money(difference))
      : amount < 0
        ? text.approve(money(wireMoney(-amount, currency)))
        : text.exchangeHelp;
  return (
    <>
      {parts.length > 0 && <Split order={order} funding={funding} parts={parts} />}
      <Section
        title={text.reviewExchange}
        action={{ label: text.select, onAction: () => setSelected(undefined) }}
      >
        {choices.map(({ line, quantity, variants }) => {
          const variant = variants.find((one) => one.variant === form.values.items[line]);
          return (
            variant && (
              <strong key={line}>
                {quantity} × {nameOfThing(variant)}
              </strong>
            )
          );
        })}
        <Amount name={text.originalValue}>{money(returned)}</Amount>
        <Amount name={text.replaced}>{money(replacement)}</Amount>
        <Amount name={text.difference}>
          <strong>{money(difference)}</strong>
        </Amount>
        <Approval
          needsPerson={{ kind: amount < 0 ? "refund" : "send", consequence }}
          reviewAgain={() => setSelected(undefined)}
          submit={text.confirmExchange}
          save={async () => {
            const outcome = await run((decision) =>
              decision.send("orders.exchange", (once) => ({ ...request, once, seen })),
            );
            if (outcome.status === "saved_earlier") toast.warning(outcome.refusal.message);
            else if (outcome.status !== "saved") return settled(outcome);
            else toast.success(text.exchanged);
            await navigate({
              to: "/orders/$order",
              params: { order: outcome.status === "saved" ? outcome.value.id : nameOf(order) },
              replace: true,
            });
          }}
        >
          <p>{consequence}</p>
        </Approval>
      </Section>
    </>
  );
}

interface ReplacementProps {
  order: Order;
  parcel: Parcel;
  address: NonNullable<Order["address"]>;
  deciding: OrderDecision;
}

export function Replacement({ order, parcel, address, deciding }: ReplacementProps) {
  const text = useWords(words);
  const { run, settled } = deciding;
  const navigate = useNavigate();
  const describe = useThings();
  const [revision] = useState(order.revision);
  const lost = parcel.state === "lost";
  const form = useForm<{ street: string; reason: Question<"orders.replace">["reason"] | null }>({
    saved: { reason: lost ? "lost" : null, street: address.line1 },
    required: ["street", "reason"],
    save: async ({ street, reason }) => {
      if (!reason) return;
      const outcome = await run((decision) =>
        decision.send("orders.replace", (once) => ({
          id: order.id,
          parcel: parcel.number,
          revision,
          street: street.trim(),
          reason,
          once,
        })),
      );
      const problem = settled(outcome);
      if (problem) return problem;
      toast.success(text.replacedParcel(parcel.number));
      await navigate({ to: "/orders/$order", params: { order: nameOf(order) }, replace: true });
    },
  });
  return (
    <Section
      title={text.replacedParcel(parcel.number)}
      description={describe(
        order.lines.flatMap((line) => {
          const thing = parcel.things.find((one) => one.line === line.id);
          return thing ? [{ ...line, quantity: thing.quantity }] : [];
        }),
      )}
    >
      <StepForm
        form={form}
        submit={text.replace}
        needsPerson={{ kind: "send", consequence: text.noCharge }}
      >
        {lost ? (
          <p>{text.reasons.lost}</p>
        ) : (
          <SelectField
            label={text.reason}
            choices={(["address", "refused", "damaged"] as const).map((value) => ({
              value,
              label: text.reasons[value],
            }))}
            {...form.field("reason")}
          />
        )}
        <TextField
          label={text.street}
          hint={[address.line2, address.city, address.region, address.postcode, address.country]
            .filter(Boolean)
            .join(", ")}
          {...form.field("street")}
        />
        <p>{text.noCharge}</p>
      </StepForm>
    </Section>
  );
}
