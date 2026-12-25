import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { dataModule, type Collections } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import { paymentsModule, type Providers } from "@repo/payments/runtime";
import type { Database, Module, Site } from "@repo/runtime";
import {
  allBackupRules,
  attentionModule,
  jobsModule,
  limitsModule,
  releasesModule,
  siteModule,
  whenLiveOf,
} from "@repo/runtime/host";
import { staffModule } from "@repo/staff/runtime";

import { settingsOf } from "./providers.ts";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Database | Collections | Providers | Site>[] = [
  releasesModule,
  jobsModule,
  limitsModule,
  siteModule,
  filesModule,
  emailModule,
  dataModule,
  pagesModule,
  accountsModule,
  accessModule,
  paymentsModule(settingsOf),
  staffModule,
  attentionModule,
];

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
