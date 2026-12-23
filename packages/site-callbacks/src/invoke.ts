import { DiscountProposal, type DiscountInput } from "@repo/commerce-contract";
import {
  defineHandler,
  makeJobs,
  ScheduleEvent,
  type Handler,
  type JobsOptions,
  type Schedule,
} from "@repo/jobs";
import type { Values, WriteResult } from "@repo/records/types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CheckoutPaid, type Callbacks } from "./contracts.ts";
import type { InvokeDiscount, InvokeJob } from "./types.ts";

interface Options extends Omit<JobsOptions, "handlers" | "schedules"> {
  readonly callbacks: Callbacks | undefined;
  readonly invoke: InvokeJob | undefined;
  readonly createForCustomer:
    | ((
        customerId: string,
        collection: string,
        key: string,
        values: Values,
      ) => Promise<WriteResult>)
    | undefined;
}

export function siteJobs({ callbacks, invoke, createForCustomer, ...options }: Options) {
  const handlers: Handler[] = [];
  const schedules: Schedule[] = [];
  for (const callback of callbacks ?? []) {
    if (callback.kind === "discount") continue;
    if (callback.kind === "checkout.paid") {
      handlers.push(
        defineHandler({
          name: callback.kind,
          version: callback.version,
          schema: CheckoutPaid,
          run: ({ deliveryId, attempt, payload: { checkout } }) =>
            Effect.promise(async () => {
              if (!invoke) throw new Error("The Site Worker is unavailable.");
              const { recipientId, id } = checkout;
              await invoke({
                kind: callback.kind,
                version: callback.version,
                deliveryId,
                attempt,
                checkout,
                ...(recipientId &&
                  createForCustomer && {
                    async createIfAbsent(collection, key, values) {
                      if (
                        key !== id &&
                        !checkout.resources.some((resource) => key === id + ":" + resource)
                      )
                        return { status: "forbidden" };
                      return createForCustomer(recipientId, collection, key, values);
                    },
                  }),
              });
            }),
        }),
      );
    } else {
      const { name, cron, timezone, version } = callback;
      const handler = "schedule:" + name;
      schedules.push({ name, handler, cron, timezone, version });
      handlers.push(
        defineHandler({
          name: handler,
          version,
          schema: ScheduleEvent,
          run: ({ deliveryId, attempt, payload }) =>
            Effect.promise(async () => {
              if (!invoke || payload.name !== name) throw new Error("The schedule is unavailable.");
              await invoke({ kind: "schedule", version, deliveryId, attempt, ...payload });
            }),
        }),
      );
    }
  }
  const jobs = makeJobs({ ...options, handlers, schedules });
  const recover = Effect.fnUntraced(function* (deployment?: number) {
    if (deployment !== undefined) yield* jobs.configure(deployment);
    if (schedules.length) yield* jobs.tick();
    if (handlers.length) yield* jobs.drain();
  });
  return { ...jobs, recover };
}

const proposal = Schema.decodeUnknownOption(DiscountProposal, { onExcessProperty: "error" });

export function discountHooks(
  callbacks: Callbacks | undefined,
  invoke: InvokeDiscount | undefined,
  release?: string,
) {
  const hooks = new Map<string, (input: DiscountInput) => Promise<DiscountProposal>>();
  for (const callback of callbacks ?? []) {
    if (callback.kind !== "discount") continue;
    hooks.set(callback.variantId, async (input) => {
      if (!invoke || input.variantId !== callback.variantId)
        throw new Error("The discount hook is unavailable.");
      const result = proposal(await invoke({ ...input, ...(release && { release }) }));
      if (result._tag === "None") throw new Error("Invalid discount proposal.");
      return result.value;
    });
  }
  return Object.fromEntries(hooks);
}
