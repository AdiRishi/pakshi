import { dataModule, type Collections } from "@repo/data";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import type { Database, Module } from "@repo/runtime";
import {
  attentionModule,
  jobMigrations,
  limitsModule,
  releaseMigrations,
  siteModule,
} from "@repo/runtime/host";
import { staffModule } from "@repo/staff/runtime";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Database | Collections>[] = [
  { id: "releases", migrations: releaseMigrations },
  { id: "jobs", migrations: jobMigrations },
  limitsModule,
  siteModule,
  filesModule,
  emailModule,
  dataModule,
  staffModule,
  attentionModule,
];
