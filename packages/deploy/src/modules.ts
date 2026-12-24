import type { RuntimeConfig } from "@repo/module-plan";
import {
  bundleModules,
  checkRuntime,
  isOwnModule,
  linkRuntime,
  type Providers,
  runtimeOnlySettings,
} from "@repo/runtime-assembly";

import type { Host } from "./host.ts";
import { checkFor, type RunningRelease } from "./settings.ts";

export interface RuntimeBundle {
  readonly runtimeSource: string;
  /** Tells the person who deploys what happens. Without it, standard error gets the lines. */
  readonly report?: ((line: string) => void) | undefined;
  readonly catalogue?: string | undefined;
}

type ModuleCode = ReadonlyMap<string, string>;

const saved = (id: string) => `modules/${id}.mjs`;

/**
 * Bundles a new build's modules from this checkout and starts them once. This happens before the
 * site's record is opened, so it can't know the saved settings and uses a simulated environment.
 */
export async function buildModules(
  { runtimeSource, catalogue }: RuntimeBundle,
  config: RuntimeConfig,
): Promise<ModuleCode> {
  const code = await bundleModules(config.modules ?? [], { catalogue });
  if (config.modules)
    await checkRuntime(await linkRuntime(runtimeSource, code), config, {
      mode: "simulated",
      settings: {},
    });
  return code;
}

/**
 * Assembles a Runtime that can run each of these releases, and asks it which settings only
 * it may have. A checkout may no longer contain another release's modules, so those come from the
 * code that the site last deployed.
 */
export async function assemble(
  host: Host,
  { runtimeSource }: RuntimeBundle,
  releases: readonly RunningRelease[],
  built: ModuleCode,
) {
  const others = new Map(
    releases
      .flatMap(({ config: { modules = [] } }) => modules)
      .filter(({ id }) => !built.has(id))
      .map((module) => [module.id, module]),
  );
  const code = new Map([
    ...(await bundleModules([...others.values()].filter(isOwnModule))),
    ...built,
  ]);
  for (const id of others.keys())
    if (!code.has(id)) code.set(id, new TextDecoder().decode(await host.readObject(saved(id))));
  const source = await linkRuntime(runtimeSource, code);
  const [release] = releases;
  return {
    source,
    runtimeOnly: release && code.size ? await runtimeOnlySettings(source, release.config) : [],
  };
}

/** Starts the Runtime once for each release, with the settings it will have. */
export async function checkReleases(
  source: string,
  releases: readonly RunningRelease[],
  providers: Providers,
  saved: readonly string[],
) {
  for (const release of releases) {
    const { config } = release;
    if (config.modules)
      await checkFor(release, () => checkRuntime(source, config, providers, saved));
  }
}

/** Keeps a build's modules for later deployments that still have to run it. */
export async function saveModules(host: Host, { modules = [] }: RuntimeConfig, built: ModuleCode) {
  for (const module of modules) {
    const code = built.get(module.id);
    if (code !== undefined && !isOwnModule(module))
      await host.writeObject(saved(module.id), Buffer.from(code));
  }
}
