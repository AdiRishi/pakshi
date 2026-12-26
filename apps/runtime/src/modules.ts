import { Email } from "@repo/email";
import {
  activityModule,
  adopt,
  allBackupRules,
  attentionModule,
  findModule,
  jobsModule,
  limitsModule,
  notesModule,
  problemsModule,
  releasesModule,
  siteModule,
  webhooksModule,
  whenLiveOf,
} from "@repo/kernel";
import type { Module, ServicesOf } from "@repo/module/runtime";
import { modulesWith } from "@repo/modules/runtime";
import * as Layer from "effect/Layer";

import added from "./added-modules.js";
import { backupsModule } from "./backup/module.ts";
import { findProvider } from "./providers.ts";

const pakshis = [
  releasesModule,
  backupsModule,
  jobsModule,
  limitsModule,
  activityModule,
  siteModule,
  webhooksModule,
  ...modulesWith(findProvider),
];
/** What this site added. `faultOfAdded` says why the Runtime can't work with it. */
const { modules: fromSite, fault } = adopt(
  added,
  pakshis.map(({ id }) => id),
);
export const faultOfAdded = fault;
type Services = ServicesOf<(typeof pakshis | typeof fromSite)[number]>;
const parts: readonly Module<Services>[] = [...pakshis, ...fromSite];

const problems = problemsModule(parts, (kind, factsFor, once) =>
  Email.use(({ tellStaff }) => tellStaff(kind, factsFor, { to: "staff", secret: false, once })),
);

/** Every email that Pakshi sends for a site. */
export const emails = [...parts, problems].flatMap(({ emails = [] }) => emails);

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules = [
  ...parts,
  problems,
  attentionModule(parts),
  findModule(parts),
  notesModule(parts),
];

/** What visitors open under `/pakshi/`, and what a build has of it that only staff look at. */
export const pages = Layer.mergeAll(Layer.empty, ...modules.flatMap(({ pages }) => pages ?? []));
export const pagesInPreview = Layer.mergeAll(
  Layer.empty,
  ...modules.flatMap(({ pagesInPreview }) => pagesInPreview ?? []),
);

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
