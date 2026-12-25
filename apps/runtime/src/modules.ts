import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { dataModule, type Collections, type Published } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import type { Database, Jobs, Module } from "@repo/runtime";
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
import { staffModule } from "@repo/staff/runtime";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Database | Jobs | Collections | Published | SearchIndex>[] = [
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
  searchModule,
  staffModule,
  attentionModule,
];

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
