import type { SettingsOf, SettingValues } from "@repo/payments/provider-tools";

import { forStaff } from "./texts/staff/index.ts";

/** What the owner has to give to Pakshi, and where they find it. */
export const settings = {
  RAZORPAY_ACCOUNT: forStaff.said("account"),
  RAZORPAY_KEY_ID: forStaff.said("keyId"),
  RAZORPAY_KEY_SECRET: forStaff.said("keySecret"),
  RAZORPAY_WEBHOOK_SECRET: forStaff.said("webhookSecret"),
} satisfies SettingsOf<"razorpay">;

export type RazorpaySettings = SettingValues<typeof settings>;
