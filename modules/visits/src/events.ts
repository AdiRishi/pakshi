import * as Schema from "effect/Schema";

import { visits } from "./contract.ts";

const optional = Schema.optionalKey;
const journey = {
  anonymous: optional(Schema.String),
  account: optional(Schema.String),
};
export const interaction = Schema.Struct({
  kind: Schema.Literals(["button.click", "link.click"]),
  page: visits.operations.count.input.fields.page,
  target: Schema.String.check(Schema.isPattern(/^(?:[a-z][a-z0-9_-]{0,63}|#[1-9]\d{0,4})$/u)),
});
export const confirmed = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("form.submitted"),
    form: Schema.String,
    submission: Schema.String,
    ...journey,
  }),
  Schema.Struct({
    kind: Schema.Literal("order.paid"),
    order: Schema.String,
    amount: Schema.Int,
    currency: Schema.String,
    ...journey,
  }),
  Schema.Struct({
    kind: Schema.Literal("account.signed_in"),
    id: Schema.String,
    anonymous: Schema.String,
    account: Schema.String,
  }),
]);

export const observation = Schema.Union([
  Schema.Struct({ ...visits.operations.count.input.fields, ...journey }),
  Schema.Struct({ ...interaction.fields, ...journey }),
  Schema.Struct({
    kind: Schema.Literal("custom"),
    ...visits.operations.track.input.fields,
    ...journey,
  }),
  confirmed,
]);
export type Observation = typeof observation.Type;
export type Confirmed = typeof confirmed.Type;

/** Confirmed events are sent again after a lost reply, and reports count each ID once. */
export function eventId(event: Observation | null): string {
  if (!event || !("kind" in event)) return crypto.randomUUID();
  switch (event.kind) {
    case "order.paid":
      return "order.paid:" + event.order;
    case "form.submitted":
      return "form.submitted:" + event.submission;
    case "account.signed_in":
      return event.id;
    case "button.click":
    case "link.click":
    case "custom":
      return crypto.randomUUID();
  }
}
