import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import type { Collections, Published } from "@repo/data";
import { dataModule } from "@repo/data/runtime";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import {
  allBackupRules,
  attentionModule,
  jobsModule,
  limitsModule,
  releasesModule,
  siteModule,
  whenLiveOf,
} from "@repo/kernel";
import type { Database, Jobs, Module, Site } from "@repo/module/runtime";
import type { Providers } from "@repo/payments";
import { paymentsModule } from "@repo/payments/runtime";
import { searchModule, type SearchIndex } from "@repo/search/runtime";
import { shopModule } from "@repo/shop/runtime";
import { staffModule } from "@repo/staff/runtime";
import { transcriptsModule } from "@repo/transcripts/runtime";

import { findProvider } from "./providers.ts";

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
  accountsModule,
  accessModule,
  paymentsModule(findProvider),
  shopModule,
  searchModule,
  transcriptsModule,
  staffModule,
  attentionModule,
];

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
