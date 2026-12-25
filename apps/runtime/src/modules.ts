import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { dataModule } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import type { Database, Module } from "@repo/runtime";
import {
  allBackupRules,
  jobsModule,
  releasesModule,
  siteModule,
  whenLiveOf,
} from "@repo/runtime/host";
import { staffModule } from "@repo/staff/runtime";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Database>[] = [
  releasesModule,
  jobsModule,
  siteModule,
  filesModule,
  emailModule,
  dataModule,
  pagesModule,
  accountsModule,
  accessModule,
  staffModule,
];

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
