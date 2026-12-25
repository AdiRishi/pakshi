import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. */
export const settings = {
  RAZORPAY_ACCOUNT: {
    en: "Your merchant ID, in letters and digits. It is at the top right of Razorpay's Dashboard.",
    fr: "Votre identifiant de marchand, en lettres et en chiffres. Il est en haut à droite dans le tableau de bord de Razorpay.",
  },
  RAZORPAY_KEY_ID: {
    en: "The key that starts with rzp_live_, or rzp_test_ for a trial. In Razorpay, open Account & Settings, then API keys, and generate a key.",
    fr: "La clé qui commence par rzp_live_, ou par rzp_test_ pour un essai. Dans Razorpay, ouvrez Account & Settings, puis API keys, et générez une clé.",
  },
  RAZORPAY_KEY_SECRET: {
    en: "The secret that belongs to the key. Razorpay shows it only once, when it generates the key.",
    fr: "Le secret qui va avec la clé. Razorpay ne le montre qu'une fois, quand il génère la clé.",
  },
  RAZORPAY_WEBHOOK_SECRET: {
    en: "A long password that you make up. In Razorpay, open Account & Settings, then Webhooks, add this site's address for notices, and type the same password there.",
    fr: "Un long mot de passe que vous inventez. Dans Razorpay, ouvrez Account & Settings, puis Webhooks, ajoutez l'adresse de ce site pour les avis, et tapez-y le même mot de passe.",
  },
} as const satisfies ProviderSettings;

export type RazorpaySettings = SettingValues<typeof settings>;
