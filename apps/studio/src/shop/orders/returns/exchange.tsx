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
import { useSettled } from "../../../mutations/use-recorded.ts";
import type { Order } from "../../data.ts";
import { useThings } from "../../things.ts";
import type { Parcel } from "../parcel-list.tsx";
import type { OrderDecision } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { isAboutOrder, toReview, type Funding, type Inspection } from "./options.ts";
import { Amount, Approval, Split } from "./refund.tsx";
import { words } from "./words.ts";

interface ExchangeProps {
  order: Order;
  inspection: Inspection;
  funding: Funding;
  deciding: OrderDecision<Selection>;
}

export function Exchange(props: ExchangeProps) {
  const { order, inspection } = props;
  const query = useQuery({
    ...ask("orders.exchange_choices", { id: order.id, inspection: inspection.id }),
    // Whoever comes back to this step may have lost the right to it.
    staleTime: 0,
  });
  const choices = toReview(query, props.deciding.unanswered.at(-1)?.choices);
  return (
    <Loaded from={choices}>
      {(found) => (
        <Choices
          {...props}
          choices={found}
          readAgain={async () => {
            await query.refetch();
          }}
        />
      )}
    </Loaded>
  );
}

export interface Selection {
  readonly request: Question<"orders.review_exchange">;
  readonly review: Answer<"orders.review_exchange">;
  readonly choices: Answer<"orders.exchange_choices">;
}

function Choices({
  order,
  inspection,
  funding,
  choices,
  deciding,
  readAgain,
}: ExchangeProps & {
  choices: Answer<"orders.exchange_choices">;
  readAgain: () => Promise<void>;
}) {
  const text = useWords(words);
  const money = useMoney();
  const { texts } = useUi();
  const navigate = useNavigate();
  const settled = useSettled();
  const [connect, setConnect] = useState(false);
  const [selected, setSelected] = useState(() => deciding.unanswered.at(-1));
  /** Asks for the terms of now. Whoever may not see them any longer keeps no older ones either. */
  async function review(request: Selection["request"]) {
    try {
      return await api.call("orders.review_exchange", request);
    } catch (error) {
      if (error instanceof StaffRefusal && error.code === "not_allowed") {
        setSelected(undefined);
        await readAgain();
      }
      throw error;
    }
  }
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
        setSelected({ request, review: await review(request), choices });
      } catch (error) {
        if (!(error instanceof StaffRefusal)) throw error;
        const sent = deciding.unanswered.at(-1);
        if (error.code === "second_step") setConnect(true);
        else if (isAboutOrder(error) && sent) {
          // It can be the one without an answer that is in the way, so they can ask about that again.
          toast.warning(error.message);
          setSelected(sent);
        } else throw error;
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
  const { request } = selected;
  const { returned, replacement, difference, parts, seen } = selected.review;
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
        {selected.choices.map(({ line, quantity, variants }) => {
          const sent = request.items.find((one) => one.line === line);
          const variant = variants.find((one) => one.variant === sent?.variant);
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
          reviewAgain={async () =>
            setSelected({
              ...selected,
              review: await review(request),
            })
          }
          submit={text.confirmExchange}
          save={() =>
            deciding.run(
              (decision) =>
                decision.send("orders.exchange", (once) => ({ ...request, once, seen }), selected),
              async (outcome) => {
                if (outcome.status !== "saved" && outcome.status !== "saved_earlier")
                  return settled(outcome);
                if (!deciding.isShown()) return undefined;
                if (outcome.status === "saved") toast.success(text.exchanged);
                else toast.warning(outcome.refusal.message);
                await navigate({
                  to: "/orders/$order",
                  params: {
                    order: outcome.status === "saved" ? outcome.value.id : nameOf(order),
                  },
                  replace: true,
                });
                return undefined;
              },
            )
          }
        >
          <p>{consequence}</p>
        </Approval>
      </Section>
    </>
  );
}

/** A replacement as staff sent it, for a retry after they went to another step. */
export interface Replaced {
  readonly values: { street: string; reason: Question<"orders.replace">["reason"] | null };
  readonly revision: number;
}

interface ReplacementProps {
  order: Order;
  parcel: Parcel;
  address: NonNullable<Order["address"]>;
  deciding: OrderDecision<Replaced>;
}

export function Replacement({ order, parcel, address, deciding }: ReplacementProps) {
  const text = useWords(words);
  const settled = useSettled();
  const navigate = useNavigate();
  const describe = useThings();
  const [before] = useState(() => deciding.unanswered.at(-1));
  const [revision] = useState(before?.revision ?? order.revision);
  const lost = parcel.state === "lost";
  const form = useForm<Replaced["values"]>({
    saved: before?.values ?? { reason: lost ? "lost" : null, street: address.line1 },
    required: ["street", "reason"],
    save: async (values) => {
      const { street, reason } = values;
      if (!reason) return undefined;
      return deciding.run(
        (decision) =>
          decision.send(
            "orders.replace",
            (once) => ({
              id: order.id,
              parcel: parcel.number,
              revision,
              street: street.trim(),
              reason,
              once,
            }),
            { values, revision },
          ),
        async (outcome) => {
          if (outcome.status !== "saved" && outcome.status !== "saved_earlier")
            return settled(outcome);
          if (!deciding.isShown()) return undefined;
          if (outcome.status === "saved") toast.success(text.replacedParcel(parcel.number));
          else toast.warning(outcome.refusal.message);
          await navigate({
            to: "/orders/$order",
            params: { order: nameOf(order) },
            replace: true,
          });
          return undefined;
        },
      );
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
