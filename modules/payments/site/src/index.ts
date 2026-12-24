import type { Prepare } from "@repo/commerce-contract/site";
import type { CheckoutOperations, ShopBinding } from "@repo/payments-contract/api";
import type { Confirm, Offer, PaymentsConfig, Recovery, Start } from "@repo/payments-contract/site";
import type { ClientOptions } from "pakshi/server";

export type { CheckoutResult, CheckoutStatus, Confirmation } from "@repo/payments-contract/api";
export type { Offer, PaymentsConfig } from "@repo/payments-contract/site";

type Account = { readonly id: string };

export interface CheckoutBinding extends ShopBinding<CheckoutOperations> {
  guest(credential?: string): Promise<string>;
}

type Selection<Offers extends PaymentsConfig["offers"]> = {
  [K in keyof Offers & string]: {
    readonly offer: K;
  } & (Offers[K]["fulfilment"]["kind"] extends "access"
    ? { readonly recipient: Account }
    : Offers[K]["fulfilment"]["kind"] extends "pass"
      ? { readonly subscriber: Account; readonly agreementId?: string }
      : {});
}[keyof Offers & string];

export type Purchase<Offers extends PaymentsConfig["offers"]> = Pick<
  Start,
  "idempotencyKey" | "presentation"
> &
  Selection<Offers>;

export function personalAccess(resource: string) {
  return { kind: "access", resource } as const;
}

export function libraryPass(
  plan: string,
  periodMonths: number,
  resources: readonly [string, ...string[]],
) {
  return { kind: "pass", plan, periodMonths, resources } as const;
}

export function collectAt(collection: string) {
  return { kind: "order", collection } as const;
}

export function checkout<const Offers extends Readonly<Record<string, Offer>>>({
  offers,
  returnPath = "/",
  presentation = "hosted",
}: {
  readonly offers: Offers;
  readonly returnPath?: string;
  readonly presentation?: PaymentsConfig["presentation"];
}) {
  return {
    id: "payments" as const,
    offers,
    returnPath,
    presentation,
    client(binding: CheckoutBinding, visitor: ClientOptions = {}) {
      return {
        start(input: Purchase<Offers>) {
          const { offer, idempotencyKey, presentation: choice } = input;
          return binding.shop(
            "start",
            {
              offer,
              idempotencyKey,
              ...(choice && { presentation: choice }),
              ...("recipient" in input && { recipient: input.recipient.id }),
              ...("subscriber" in input && { subscriber: input.subscriber.id }),
              ...("agreementId" in input && { agreementId: input.agreementId }),
            },
            visitor,
          );
        },
        status(checkoutId: string) {
          return binding.shop("status", checkoutId, visitor);
        },
        recover(input: Recovery) {
          return binding.shop("recover", input, visitor);
        },
        cancel(input: Recovery) {
          return binding.shop("cancel", input, visitor);
        },
        prepare(input: Prepare) {
          return binding.shop("prepare", input, visitor);
        },
        confirm(input: Confirm) {
          return binding.shop("confirm", input, visitor);
        },
      };
    },
  };
}
