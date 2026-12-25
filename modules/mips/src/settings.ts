import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. mIPS sends all but the last by itself. */
export const settings = {
  MIPS_MERCHANT_ID: {
    en: "The merchant ID (id_merchant) that mIPS sent when it opened your account.",
    fr: "L'identifiant de marchand (id_merchant) que mIPS a envoyé à l'ouverture de votre compte.",
  },
  MIPS_ENTITY_ID: {
    en: "The entity ID (id_entity) from the same message.",
    fr: "L'identifiant d'entité (id_entity) du même message.",
  },
  MIPS_OPERATOR_ID: {
    en: "The operator ID (id_operator) from the same message.",
    fr: "L'identifiant d'opérateur (id_operator) du même message.",
  },
  MIPS_OPERATOR_PASSWORD: {
    en: "The operator's password (operator_password) from the same message.",
    fr: "Le mot de passe de l'opérateur (operator_password) du même message.",
  },
  MIPS_USERNAME: {
    en: "The user name for the API (Basic Auth) from the same message.",
    fr: "Le nom d'utilisateur pour l'API (Basic Auth) du même message.",
  },
  MIPS_PASSWORD: {
    en: "The password for the API (Basic Auth) from the same message.",
    fr: "Le mot de passe pour l'API (Basic Auth) du même message.",
  },
  MIPS_SALT: {
    en: "The salt for payment notices (IMN) from the same message.",
    fr: "Le sel (salt) pour les avis de paiement (IMN) du même message.",
  },
  MIPS_CIPHER_KEY: {
    en: "The cipher key for payment notices (IMN) from the same message.",
    fr: "La clé de chiffrement (cipher key) pour les avis de paiement (IMN) du même message.",
  },
  MIPS_CURRENCIES: {
    en: "The currencies that mIPS has approved for you, such as MUR, EUR. mIPS can take EUR, GBP, MUR, USD and ZAR.",
    fr: "Les devises que mIPS a acceptées pour vous, par exemple MUR, EUR. mIPS peut prendre EUR, GBP, MUR, USD et ZAR.",
  },
} as const satisfies ProviderSettings;

export type MipsSettings = SettingValues<typeof settings>;
