import type { SettingsOf, SettingValues } from "@repo/payments/provider-tools";

import { forStaff } from "./texts/staff/index.ts";

/** What the owner has to give to Pakshi, and where they find it. mIPS sends all but the last by itself. */
export const settings = {
  MIPS_MERCHANT_ID: forStaff.said("merchantId"),
  MIPS_ENTITY_ID: forStaff.said("entityId"),
  MIPS_OPERATOR_ID: forStaff.said("operatorId"),
  MIPS_OPERATOR_PASSWORD: forStaff.said("operatorPassword"),
  MIPS_USERNAME: forStaff.said("username"),
  MIPS_PASSWORD: forStaff.said("password"),
  MIPS_SALT: forStaff.said("salt"),
  MIPS_CIPHER_KEY: forStaff.said("cipherKey"),
  MIPS_CURRENCIES: forStaff.said("currencies"),
} satisfies SettingsOf<"mips">;

export type MipsSettings = SettingValues<typeof settings>;
