import type { DiscountInput, DiscountProposal } from "@repo/commerce-contract/site";
import type { ActionReply, StoredRecord } from "@repo/data-contract/site";
import { decodeValues, type Fields, type Label, type When as Conditions } from "@repo/fields/site";
import type { Json, JsonObject } from "@repo/protocol";

import type { When } from "./conditions.js";
import { decodeRecord, type ActionValues, type fieldsOf, type Targets } from "./data.js";

type Awaitable<T> = T | Promise<T>;

/** Site code the Runtime can run. `handler` is its permanent name. */
export interface Callback<Site> {
  readonly handler: string;
  readonly schedule?: { readonly name: string; readonly cron: string; readonly timeZone?: string };
  readonly action?: {
    readonly collection: string;
    readonly name: string;
    readonly label: Label;
    readonly record: boolean;
    readonly input: Fields;
    readonly confirm?: Label;
    readonly when?: Conditions;
  };
  run(site: Site, input: Json, targets: Targets): Promise<Json>;
}

export interface Delivery {
  /** Stays the same when a failed call is repeated. */
  readonly deliveryId: string;
  readonly attempt: number;
}

export interface PaidCheckout {
  readonly id: string;
  /** What the buyer paid for: offers from the site's code, or products from its shop. */
  readonly items: readonly (
    | { readonly offer: string; readonly quantity: number }
    | { readonly variantId: string; readonly quantity: number }
  )[];
  /** The site user who owns the purchase, or `null` for a guest. */
  readonly recipientId: string | null;
  /** Everything the recipient can now open. */
  readonly resources: readonly string[];
}

type JobInput<Rest> = { readonly id: string; readonly attempt: number } & Rest;

/**
 * Runs after something has happened. A failure is retried, so the code must be safe
 * to repeat.
 */
export function on<Site>(
  event: "checkout.paid",
  run: (
    input: Delivery & { readonly site: Site; readonly checkout: PaidCheckout },
  ) => Awaitable<void>,
): Callback<Site> {
  return {
    handler: "event:" + event,
    async run(site, input) {
      // SAFETY: The Runtime sends every event in this form.
      const { id, attempt, payload } = input as JobInput<{ payload: PaidCheckout & JsonObject }>;
      await run({ site, deliveryId: id, attempt, checkout: payload });
      return null;
    },
  };
}

export interface ScheduledRun {
  readonly name: string;
  readonly timeZone: string;
  /** The time this run was due, which can be earlier than now after an outage. */
  readonly scheduledAt: Date;
  /** Staff started this run by hand. */
  readonly manual: boolean;
}

export function schedule<Site>({
  run,
  ...declared
}: {
  readonly name: string;
  readonly cron: string;
  /** The site's own zone unless this names another. */
  readonly timeZone?: string;
  readonly run: (input: Delivery & ScheduledRun & { readonly site: Site }) => Awaitable<void>;
}): Callback<Site> {
  const { name } = declared;
  return {
    handler: "schedule:" + name,
    schedule: declared,
    async run(site, input) {
      // SAFETY: The Runtime sends every scheduled run in this form.
      const { id, attempt, scheduledAt, manual, timeZone } = input as JobInput<{
        scheduledAt: string;
        manual: boolean;
        timeZone: string;
      }>;
      await run({
        site,
        name,
        timeZone,
        deliveryId: id,
        attempt,
        scheduledAt: new Date(scheduledAt),
        manual,
      });
      return null;
    },
  };
}

export function defineDiscount<Site>(
  variantId: string,
  run: (input: DiscountInput & { readonly site: Site }) => Awaitable<DiscountProposal>,
): Callback<Site> {
  return {
    handler: "hook:discount." + variantId,
    // SAFETY: Commerce asks for a discount in this form and checks the answer.
    run: async (site, input) => run({ ...(input as DiscountInput & JsonObject), site }),
  };
}

export interface StaffMember {
  readonly id: string;
  readonly email: string | null;
  /** The member who owns the site's staff account. */
  readonly owner: boolean;
}

/** A record as one of the site's collections returns it. */
type RecordIn<Site, Name> = Site extends { data: infer Data }
  ? Name extends keyof Data
    ? Data[Name] extends { get(id: string): Promise<infer Found> }
      ? NonNullable<Found>
      : never
    : never
  : never;

type FieldsIn<Site, Name> = Site extends { data: infer Data }
  ? Name extends keyof Data
    ? Data[Name] extends { readonly [fieldsOf]?: infer F extends Fields }
      ? F
      : never
    : never
  : never;

type ActionCall = {
  readonly staff: StaffMember & JsonObject;
  readonly record: StoredRecord | null;
  readonly key: string;
  readonly input: JsonObject;
};

/**
 * Adds a button to every record in Studio, or one above the list with `record: false`.
 * The Runtime checks the input and that nobody has changed the record since the staff
 * member read it. This code decides everything else.
 */
export function action<
  Site,
  const Name extends string,
  const Input extends Fields = {},
  const FromRecord extends boolean = true,
>(
  collection: Name,
  name: string,
  {
    label,
    record: fromRecord,
    input: fields,
    confirm,
    when,
    run,
  }: {
    readonly label: Label;
    /** What staff read before they agree. Studio names the record itself. */
    readonly confirm?: Label;
    /** `false` for an action that needs no record, such as one that creates it. */
    readonly record?: FromRecord;
    readonly input?: Input;
    /**
     * Offers the action only for records that match, as in `{ status: { booked: true, cancelled:
     * false } }`. The Runtime checks it before the action runs.
     */
    readonly when?: FromRecord extends false ? never : When<FieldsIn<NoInfer<Site>, Name>>;
    readonly run: (
      context: {
        readonly site: Site;
        readonly staff: StaffMember;
        /**
         * Stays the same when staff repeat a run whose reply was lost. Pass it to
         * `createIfAbsent`, so that the repeat finds the record instead of adding another.
         */
        readonly key: string;
        readonly input: ActionValues<Input>;
      } & (FromRecord extends false ? unknown : { readonly record: RecordIn<NoInfer<Site>, Name> }),
    ) => Awaitable<ActionReply | void>;
  },
): Callback<Site> {
  return {
    handler: `action:${collection}.${name}`,
    action: {
      collection,
      name,
      label,
      record: fromRecord !== false,
      input: fields ?? {},
      ...(confirm && { confirm }),
      // SAFETY: A condition holds plain values, whatever the fields of the collection are.
      ...(when && { when: when as Conditions }),
    },
    async run(site, call, targets) {
      // SAFETY: The Data module checked the input and read the record before this call.
      const { staff, record, key, input } = call as ActionCall;
      const context = {
        site,
        staff,
        key,
        ...(record && { record: decodeRecord(targets, collection, record) }),
        input: decodeValues(fields ?? {}, input),
      };
      // SAFETY: The two calls above decode with the fields that `run` was typed from.
      const reply = await run(context as never);
      return reply ?? { status: "done" };
    },
  };
}
