import { accessModule } from "@repo/access/runtime";
import { accountsModule, rateLimitModule } from "@repo/accounts/runtime";
import { dataModule } from "@repo/data/runtime";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { invoicesModule } from "@repo/invoices/runtime";
import type { Module } from "@repo/module/runtime";
import { type FindProvider, paymentsModule } from "@repo/payments/runtime";
import { searchModule } from "@repo/search/runtime";
import { shopModule } from "@repo/shop/runtime";
import { staffModule } from "@repo/staff/runtime";
import { transcriptsModule } from "@repo/transcripts/runtime";

const withEmails = (findProvider: FindProvider) => [
  dataModule,
  accountsModule,
  rateLimitModule,
  accessModule,
  invoicesModule,
  paymentsModule(findProvider),
  shopModule,
  searchModule,
  transcriptsModule,
  staffModule,
];

type ServicesOf<One> = One extends Module<infer Services> ? Services : never;
type Services = ServicesOf<
  ReturnType<typeof withEmails>[number] | typeof filesModule | ReturnType<typeof emailModule<never>>
>;

/** Everything that Pakshi can do, in the order in which their tables are made. */
export function modulesWith(findProvider: FindProvider): readonly Module<Services>[] {
  const others: readonly Module<Services>[] = withEmails(findProvider);
  // Staff change the words of the emails that the others send.
  const emails = () => others.flatMap((one) => one.emails ?? []);
  return [filesModule, emailModule(emails), ...others];
}
