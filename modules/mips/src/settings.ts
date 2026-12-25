import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. mIPS sends all but the last by itself. */
export const settings = {
  MIPS_MERCHANT_ID: "The merchant ID (id_merchant) that mIPS sent when it opened your account.",
  MIPS_ENTITY_ID: "The entity ID (id_entity) from the same message.",
  MIPS_OPERATOR_ID: "The operator ID (id_operator) from the same message.",
  MIPS_OPERATOR_PASSWORD: "The operator's password (operator_password) from the same message.",
  MIPS_USERNAME: "The user name for the API (Basic Auth) from the same message.",
  MIPS_PASSWORD: "The password for the API (Basic Auth) from the same message.",
  MIPS_SALT: "The salt for payment notices (IMN) from the same message.",
  MIPS_CIPHER_KEY: "The cipher key for payment notices (IMN) from the same message.",
  MIPS_CURRENCIES:
    "The currencies that mIPS has approved for you, such as MUR, EUR. mIPS can take EUR, GBP, MUR, USD and ZAR.",
} as const satisfies ProviderSettings;

export type MipsSettings = SettingValues<typeof settings>;
