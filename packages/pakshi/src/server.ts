import { createClient, type RuntimeBinding, type SiteConfig } from "@repo/sdk-client";
import type { DiscountInvocation, JobInvocation } from "@repo/site-callbacks/types";

import type { SiteCallbacks } from "./callbacks.js";

export type { StaffInvocation, StaffDecision } from "@repo/records/types";
export { createClient, type ClientOptions, type RuntimeBinding } from "@repo/sdk-client";
export type {
  DiscountProposal,
  DiscountInvocation,
  JobInvocation,
} from "@repo/site-callbacks/types";

interface WorkerBindings<Config extends SiteConfig> {
  readonly PAKSHI: RuntimeBinding<Config>;
  readonly PAKSHI_RELEASE?: string;
}

export async function runJob<Config extends SiteConfig>(
  config: Config & SiteCallbacks<Config>,
  env: WorkerBindings<Config>,
  input: JobInvocation,
) {
  const { deliveryId, attempt } = input;
  for (const callback of config.callbacks) {
    if (callback.kind === "discount" || input.version !== callback.version) continue;
    if (callback.kind === "checkout.paid" && input.kind === callback.kind) {
      const site = createClient(config, env.PAKSHI, { createIfAbsent: input.createIfAbsent });
      return callback.run({ site, deliveryId, attempt, checkout: input.checkout });
    }
    if (
      callback.kind === "schedule" &&
      input.kind === callback.kind &&
      input.name === callback.name
    ) {
      const site = createClient(config, env.PAKSHI);
      const { name, scheduledAt, timezone, manual } = input;
      return callback.run({ site, deliveryId, attempt, name, scheduledAt, timezone, manual });
    }
  }
  throw new Error("The job is unavailable in this release.");
}

export async function runDiscount<Config extends SiteConfig>(
  config: Config & SiteCallbacks<Config>,
  env: WorkerBindings<Config>,
  input: DiscountInvocation,
) {
  const { release, ...quote } = input;
  if (release !== env.PAKSHI_RELEASE) throw new Error("The discount release changed.");
  for (const callback of config.callbacks) {
    if (callback.kind === "discount" && callback.variantId === quote.variantId) {
      return callback.run({ ...quote, site: createClient(config, env.PAKSHI) });
    }
  }
  throw new Error("The discount is unavailable in this release.");
}
