import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { dataModule } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import { paymentsModule, type Providers, type SiteAddress } from "@repo/payments/runtime";
import type { Database, Module } from "@repo/runtime";
import { jobMigrations, releaseMigrations, siteModule, whenLiveOf } from "@repo/runtime/host";
import { staffModule } from "@repo/staff/runtime";

import { settingsOf } from "./providers.ts";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Database | Providers | SiteAddress>[] = [
  { id: "releases", migrations: releaseMigrations },
  { id: "jobs", migrations: jobMigrations },
  siteModule,
  filesModule,
  emailModule,
  dataModule,
  pagesModule,
  accountsModule,
  accessModule,
  paymentsModule(settingsOf),
  staffModule,
];

export const whenLive = whenLiveOf(modules);
