import { Email } from "@repo/email";
import {
  activityModule,
  adopt,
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
import { dispatcherOf, payloadVersion } from "@repo/module/host";
import { Database, type Module, type ServicesOf } from "@repo/module/runtime";
import { usageModule } from "@repo/module/usage";
import { modulesWith } from "@repo/modules/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import added from "./added-modules.js";
import { backupsModule } from "./backup/module.ts";
import { modeOf, type Bound } from "./bindings.ts";
import { findProvider } from "./providers.ts";
import { simulation } from "./simulation/module.ts";

const pakshis = [
  releasesModule,
  backupsModule,
  jobsModule,
  limitsModule,
  usageModule,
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

const assemble = (installed: readonly Module<Services>[]) => [
  ...installed,
  problemsModule(installed, (kind, factsFor, once) =>
    Email.use(({ tellStaff }) => tellStaff(kind, factsFor, { to: "staff", secret: false, once })),
  ),
  attentionModule(installed),
  findModule(installed),
  notesModule(installed),
];

export const modules = assemble(parts);
export function modulesFor(bound: Bound) {
  const mode = modeOf(bound);
  return mode === "live" ? modules : [...modules, simulation(mode === "local")];
}

export const jobVersions = new Map(
  modules.flatMap(({ jobs, work = [] }) => [
    ...work.map(({ name, payloadVersion }) => [name, payloadVersion] as const),
    ...Array.from(
      jobs?.requests ?? [],
      ([name, job]) => [name, payloadVersion(job.payloadSchema)] as const,
    ),
  ]),
);
export const emails = modules.flatMap(({ emails = [] }) => emails);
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

export const installed = forInstalled((parts) => {
  const onActivation = whenLiveOf(parts);
  const jobs = dispatcherOf(
    parts.flatMap(({ jobs }) => jobs ?? []),
    parts.flatMap(({ work }) => work ?? []),
  );
  return {
    parts,
    onActivation,
    jobs,
    canRun: (name: string, version: string) =>
      name === onActivation.job
        ? version === onActivation.payloadVersion
        : jobs.has(name) && version === jobVersions.get(name),
  };
});
