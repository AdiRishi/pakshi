import { accessModule } from "@repo/access/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { emailModule } from "@repo/email/runtime";
import { filesModule } from "@repo/files/runtime";
import { pagesModule } from "@repo/pages";
import type { Module } from "@repo/runtime";
import { jobMigrations, releaseMigrations, siteModule } from "@repo/runtime/host";

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module[] = [
  { id: "releases", migrations: releaseMigrations },
  { id: "jobs", migrations: jobMigrations },
  siteModule,
  filesModule,
  emailModule,
  pagesModule,
  accountsModule,
  accessModule,
];
