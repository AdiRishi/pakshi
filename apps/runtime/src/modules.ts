import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { dataModule, type Collections, type Published } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import { paymentsModule, type Providers } from "@repo/payments/runtime";
import type { Database, Jobs, Module, Site } from "@repo/runtime";
import {
  allBackupRules,
  attentionModule,
  jobsModule,
  limitsModule,
  releasesModule,
  siteModule,
  whenLiveOf,
} from "@repo/runtime/host";
import { searchModule, type SearchIndex } from "@repo/search/runtime";
import { shopModule } from "@repo/shop/runtime";
import { staffModule } from "@repo/staff/runtime";

import { aboutProvider } from "./providers.ts";

type Services = Database | Jobs | Site | Collections | Published | Providers | SearchIndex;

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Services>[] = [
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
  paymentsModule(aboutProvider),
  shopModule,
  searchModule,
  staffModule,
  attentionModule,
];

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
