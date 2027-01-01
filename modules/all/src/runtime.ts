import { accessModule } from "@repo/access/runtime";
import {
  accountsModule,
  groupsModule,
  rateLimitModule,
  stillAllowed,
} from "@repo/accounts/runtime";
import { records } from "@repo/data/contract";
import {
  type AudienceSelections,
  canReadEmailSource,
  dataModule,
  readMedia,
  reviewAudience,
} from "@repo/data/runtime";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { invoicesModule } from "@repo/invoices/runtime";
import { answerTo, type Module, type ServicesOf } from "@repo/module/runtime";
import { type FindProvider, paymentsModule } from "@repo/payments/runtime";
import { searchModule } from "@repo/search/runtime";
import { shopModule } from "@repo/shop/runtime";
import { refuseAssigned, staffModule } from "@repo/staff/runtime";
import { transcriptsModule } from "@repo/transcripts/runtime";
import { visitsModule } from "@repo/visits/runtime";

const withEmails = (findProvider: FindProvider) => [
  dataModule,
  accountsModule,
  groupsModule,
  rateLimitModule,
  accessModule,
  invoicesModule,
  paymentsModule(findProvider),
  shopModule,
  searchModule,
  transcriptsModule,
  visitsModule,
  {
    ...staffModule,
    answers: [...(staffModule.answers ?? []), answerTo(records, "removed", refuseAssigned)],
  },
];

type Services =
  | AudienceSelections
  | ServicesOf<
      | ReturnType<typeof withEmails>[number]
      | typeof filesModule
      | ReturnType<typeof emailModule<never>>
    >;

/** Everything that Pakshi can do, in the order in which their tables are made. */
export function modulesWith(findProvider: FindProvider): readonly Module<Services>[] {
  const others: readonly Module<Services>[] = withEmails(findProvider);
  // Staff change the words of the emails that the others send.
  const emails = () => others.flatMap((one) => one.emails ?? []);
  return [
    filesModule,
    emailModule(emails, {
      canReadSource: canReadEmailSource,
      readMedia,
      stillAllowed,
      reviewAudience,
    }),
    ...others,
  ];
}
