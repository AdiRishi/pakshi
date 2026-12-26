import type { Access } from "@repo/access";
import { accessModule } from "@repo/access/runtime";
import type { Accounts, CurrentAccount } from "@repo/accounts";
import { accountsModule, rateLimitModule } from "@repo/accounts/runtime";
import type { Collections, Published, Records } from "@repo/data";
import { dataModule } from "@repo/data/runtime";
import type { Email } from "@repo/email";
import { type Delivery, emailModule } from "@repo/email/runtime";
import type { Files, Shelf } from "@repo/files";
import { type FileServices, filesModule } from "@repo/files/runtime";
import { invoicesModule, type Printer } from "@repo/invoices/runtime";
import {
  activityModule,
  allBackupRules,
  attentionModule,
  findModule,
  jobsModule,
  limitsModule,
  releasesModule,
  siteModule,
  whenLiveOf,
} from "@repo/kernel";
import type {
  Bucket,
  Database,
  Events,
  Jobs,
  Limits,
  Module,
  Modules,
  ShownEmail,
  Site,
  Studio,
  WorkersAi,
} from "@repo/module/runtime";
import type { Books, Providers } from "@repo/payments";
import { paymentsModule } from "@repo/payments/runtime";
import { searchModule, type SearchIndex } from "@repo/search/runtime";
import { shopModule } from "@repo/shop/runtime";
import { staffModule } from "@repo/staff/runtime";
import { transcriptsModule } from "@repo/transcripts/runtime";
import * as Layer from "effect/Layer";

import { findProvider } from "./providers.ts";

type Services =
  | Access
  | Books
  | Bucket
  | Accounts
  | CurrentAccount
  | Database
  | Delivery
  | Email
  | Events
  | Files
  | FileServices
  | Shelf
  | Jobs
  | Limits
  | Modules
  | Printer
  | Site
  | Studio
  | WorkersAi
  | Collections
  | Published
  | Records
  | Providers
  | SearchIndex;

const parts: readonly Module<Services>[] = [
  releasesModule,
  jobsModule,
  limitsModule,
  activityModule,
  siteModule,
  filesModule,
  emailModule(() => emails),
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

/** Every email that Pakshi sends for a site. */
export const emails: readonly ShownEmail<Services>[] = parts.flatMap(({ emails = [] }) => emails);

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules: readonly Module<Services>[] = [
  ...parts,
  attentionModule(parts),
  findModule(parts),
];

/** What visitors open under `/pakshi/`, and what a build has of it that only staff look at. */
export const pages = Layer.mergeAll(Layer.empty, ...modules.flatMap(({ pages }) => pages ?? []));
export const pagesInPreview = Layer.mergeAll(
  Layer.empty,
  ...modules.flatMap(({ pagesInPreview }) => pagesInPreview ?? []),
);

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
