import type { SitePaymentProvider } from "../wire/payment-provider.ts";
import type { SiteDefinition } from "./site.ts";

/** The companies that can collect money, and the keys that only the owner can get from each. */
export const paymentCompanies = {
  stripe: { title: "Stripe", keys: ["STRIPE_ACCOUNT", "STRIPE_SECRET_KEY"] },
  razorpay: {
    title: "Razorpay",
    keys: ["RAZORPAY_ACCOUNT", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
  },
  mips: {
    title: "mIPS",
    keys: [
      "MIPS_MERCHANT_ID",
      "MIPS_ENTITY_ID",
      "MIPS_OPERATOR_ID",
      "MIPS_OPERATOR_PASSWORD",
      "MIPS_USERNAME",
      "MIPS_PASSWORD",
      "MIPS_SALT",
      "MIPS_CIPHER_KEY",
      "MIPS_CURRENCIES",
    ],
  },
} as const;
export type PaymentCompany = keyof typeof paymentCompanies;
export type KeyOf<Company extends PaymentCompany> =
  (typeof paymentCompanies)[Company]["keys"][number];

export const isPaymentCompany = (name: string): name is PaymentCompany =>
  Object.hasOwn(paymentCompanies, name);

/** A provider that the site brings itself. */
export const sitePaymentProvider = (
  { payments }: Pick<SiteDefinition, "payments">,
  name: string,
): SitePaymentProvider | undefined => payments?.providers?.[name];

function companyNamed(
  site: SiteDefinition,
  name: string,
): { readonly title: string; readonly keys: readonly string[] } | null {
  if (isPaymentCompany(name)) return paymentCompanies[name];
  const own = sitePaymentProvider(site, name);
  return own ? { title: own.title, keys: Object.keys(own.secrets) } : null;
}

export const googleKeys = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;

/** The secrets without which a site can't go online, because its code or its sign-in reads them. */
export const requiredSecrets = ({ secrets, accounts }: SiteDefinition): readonly string[] => [
  ...secrets,
  ...(accounts?.signInWith.includes("google") ? googleKeys : []),
];

/** Who collects money for a site, each of them once. A site goes online without their keys. */
export const companiesOf = (site: SiteDefinition) => {
  const collects = Object.entries(site.payments?.currencies ?? {});
  return [...new Set(collects.map(([, name]) => name))].flatMap((name) => {
    const company = companyNamed(site, name);
    const currencies = collects.flatMap(([currency, by]) => (by === name ? [currency] : []));
    return company ? [{ ...company, currencies }] : [];
  });
};
