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
import { Database, type Module, type ServicesOf } from "@repo/module/runtime";
import { modulesWith } from "@repo/modules/runtime";
import * as Effect from "effect/Effect";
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

const assemble = (installed: readonly Module<Services>[]) => [
  ...installed,
  problems,
  attentionModule(installed),
  findModule(installed),
  notesModule(installed),
];

export const modules = assemble(parts);
const optional = parts.filter((part) => part.installWhen);

// Preparing another release can install storage while the previous release still serves requests.
export function forInstalled<A>(build: (installed: typeof modules) => A) {
  const handlers = new Map([["", build(modules)]]);
  return Effect.map(Database, ({ hasModule }) => {
    const absent = optional.filter(({ id }) => !hasModule(id));
    const key = absent.map(({ id }) => id).join(",");
    const known = handlers.get(key);
    if (known !== undefined) return known;
    const result = build(assemble(parts.filter((part) => !absent.includes(part))));
    handlers.set(key, result);
    return result;
  });
}

/** What visitors open under `/pakshi/`, and what a build has of it that only staff look at. */
export const pages = Layer.mergeAll(Layer.empty, ...modules.flatMap(({ pages }) => pages ?? []));
export const pagesInPreview = Layer.mergeAll(
  Layer.empty,
  ...modules.flatMap(({ pagesInPreview }) => pagesInPreview ?? []),
);

export const backupRules = allBackupRules(modules);

export const whenLive = whenLiveOf(modules);
export const installed = forInstalled((parts) => ({ parts, onActivation: whenLiveOf(parts) }));
