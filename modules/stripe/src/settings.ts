import type { SettingsOf, SettingValues } from "@repo/payments/provider-tools";
import type * as Redacted from "effect/Redacted";

import { forStaff } from "./texts/staff/index.ts";

/** What the owner has to give to Pakshi, and where they find it. */
export const settings = {
  STRIPE_ACCOUNT: forStaff.said("account"),
  STRIPE_SECRET_KEY: forStaff.said("secretKey"),
} satisfies SettingsOf<"stripe">;

export type StripeSettings = SettingValues<typeof settings> & {
  /** Of the webhook that the owner made by hand. Without it, Pakshi makes one. */
  readonly STRIPE_WEBHOOK_SECRET: Redacted.Redacted | null;
};
