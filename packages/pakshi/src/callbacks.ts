import type { Client, SiteConfig } from "@repo/sdk-client";
import type {
  Delivery,
  DiscountProposal,
  DiscountInput,
  PaidCheckout,
  ScheduledRun,
} from "@repo/site-callbacks/types";

type Run<Site, Input, Result = void> = (
  input: Input & { readonly site: Site },
) => Result | Promise<Result>;

export function on<Site>(
  event: "checkout.paid",
  run: Run<Site, Delivery & { readonly checkout: PaidCheckout }>,
) {
  return { kind: event, version: 1, run } as const;
}

export function schedule<Site>(options: {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
  readonly run: Run<Site, Delivery & ScheduledRun>;
}) {
  return { kind: "schedule", version: 1, ...options } as const;
}

export function defineDiscount<Site>(
  variantId: string,
  run: Run<Site, DiscountInput, DiscountProposal>,
) {
  return { kind: "discount", variantId, run } as const;
}

type Callback<Site> = ReturnType<
  typeof on<Site> | typeof schedule<Site> | typeof defineDiscount<Site>
>;

export interface SiteCallbacks<Config extends SiteConfig> {
  readonly callbacks: readonly Callback<Client<Config>>[];
}

export function defineSite<const Config extends SiteConfig>(config: Config): Config;
export function defineSite<const Config extends SiteConfig>(
  config: Config,
  callbacks: SiteCallbacks<NoInfer<Config>>["callbacks"],
): Config & SiteCallbacks<Config>;
export function defineSite<const Config extends SiteConfig>(
  config: Config,
  callbacks?: SiteCallbacks<Config>["callbacks"],
) {
  return callbacks ? { ...config, callbacks } : config;
}
