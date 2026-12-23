import type { DiscountInput, DiscountProposal } from "@repo/commerce-contract/site";
import type { RecordsApi } from "@repo/records/types";

export type { DiscountInput, DiscountProposal } from "@repo/commerce-contract/site";

export type PaidCheckout = {
  readonly id: string;
  readonly offer: string;
  readonly recipientId: string | null;
  readonly resources: readonly string[];
};

export interface ScheduledRun {
  readonly name: string;
  readonly timezone: string;
  readonly scheduledAt: string;
  readonly manual: boolean;
}

export interface Delivery {
  readonly deliveryId: string;
  readonly attempt: number;
}

export type JobInvocation = Delivery & { readonly version: 1 } & (
    | {
        readonly kind: "checkout.paid";
        readonly checkout: PaidCheckout;
        readonly createIfAbsent?: RecordsApi["recordCreateIfAbsent"];
      }
    | ({ readonly kind: "schedule" } & ScheduledRun)
  );

export interface DiscountInvocation extends DiscountInput {
  readonly release?: string;
}

export type InvokeDiscount = (input: DiscountInvocation) => Promise<DiscountProposal>;
export type InvokeJob = (input: JobInvocation) => Promise<void>;

export interface JobRelease {
  readonly deployment: number;
  readonly preview: boolean;
}
