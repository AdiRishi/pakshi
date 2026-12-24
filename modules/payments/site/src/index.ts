import type { Prepare } from "@repo/commerce-contract/site";
import type { CheckoutOperations } from "@repo/payments-contract/api";
import type { Confirm, Offer, PaymentsConfig, Recovery, Start } from "@repo/payments-contract/site";
import type { Connection } from "pakshi";

export type { CheckoutResult, CheckoutStatus, Confirmation } from "@repo/payments-contract/api";
export type { Offer, PaymentsConfig } from "@repo/payments-contract/site";

type Account = { readonly id: string };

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
    client(connection: Connection) {
      return {
        start(input: Purchase<Offers>) {
          const { offer, idempotencyKey, presentation: choice } = input;
          return connection.invoke<CheckoutOperations["start"]["result"]>("start", {
            offer,
            idempotencyKey,
            ...(choice && { presentation: choice }),
            ...("recipient" in input && { recipient: input.recipient.id }),
            ...("subscriber" in input && { subscriber: input.subscriber.id }),
            ...("agreementId" in input && { agreementId: input.agreementId }),
          });
        },
        status(checkoutId: string) {
          return connection.invoke<CheckoutOperations["status"]["result"]>("status", checkoutId);
        },
        recover(input: Recovery) {
          return connection.invoke<CheckoutOperations["recover"]["result"]>("recover", input);
        },
        cancel(input: Recovery) {
          return connection.invoke<CheckoutOperations["cancel"]["result"]>("cancel", input);
        },
        prepare(input: Prepare) {
          return connection.invoke<CheckoutOperations["prepare"]["result"]>("prepare", input);
        },
        confirm(input: Confirm) {
          return connection.invoke<CheckoutOperations["confirm"]["result"]>("confirm", input);
        },
      };
    },
  };
}
