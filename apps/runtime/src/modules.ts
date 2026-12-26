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
import { modulesWith } from "@repo/modules/runtime";
import * as Layer from "effect/Layer";

import { findProvider } from "./providers.ts";

const parts = [
  releasesModule,
  jobsModule,
  limitsModule,
  activityModule,
  siteModule,
  ...modulesWith(findProvider),
];

/** Every email that Pakshi sends for a site. */
export const emails = parts.flatMap(({ emails = [] }) => emails);

/** Everything that Pakshi can do, in the order in which their tables are made. */
export const modules = [...parts, attentionModule(parts), findModule(parts)];

/** What visitors open under `/pakshi/`, and what a build has of it that only staff look at. */
export const pages = Layer.mergeAll(Layer.empty, ...modules.flatMap(({ pages }) => pages ?? []));
export const pagesInPreview = Layer.mergeAll(
  Layer.empty,
  ...modules.flatMap(({ pagesInPreview }) => pagesInPreview ?? []),
);

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
