import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. */
export const settings = {
  RAZORPAY_ACCOUNT:
    "Your merchant ID, in letters and digits. It is at the top right of Razorpay's Dashboard.",
  RAZORPAY_KEY_ID:
    "The key that starts with rzp_live_, or rzp_test_ for a trial. In Razorpay, open Account & Settings, then API keys, and generate a key.",
  RAZORPAY_KEY_SECRET:
    "The secret that belongs to the key. Razorpay shows it only once, when it generates the key.",
  RAZORPAY_WEBHOOK_SECRET:
    "A long password that you make up. In Razorpay, open Account & Settings, then Webhooks, add this site's address for notices, and type the same password there.",
} as const satisfies ProviderSettings;

export type RazorpaySettings = SettingValues<typeof settings>;
