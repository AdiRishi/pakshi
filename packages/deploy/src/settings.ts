import type { RuntimeConfig } from "@repo/module-plan";
import { settingPrefix } from "@repo/protocol";
import { moduleSettings } from "@repo/publish-worker";
import { operatorSettings, type ReleaseBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";

/** The operator's choices for one site. */
export const Settings = Schema.Struct({
  mode: Schema.Literals(["production", "simulated"]),
  /** `PAKSHI_*` settings by their full names. */
  values: Schema.Record(Schema.String, Schema.String),
  /**
   * The backup that a restore loads. It counts until a deployment has finished with the database
   * that the site has now, so nothing has to remove it.
   */
  restoring: Schema.optionalKey(Schema.String),
});
export type Settings = typeof Settings.Type;
export type OperatorSettings = Readonly<Record<string, string>>;

/** A release that the new Runtime has to run. The one being deployed has no name. */
export interface RunningRelease {
  readonly config: RuntimeConfig;
  readonly name?: string;
}

/** What the site's own code reads, by the full names. */
export interface OwnSettings {
  /** What this build declares. */
  readonly site: OperatorSettings;
  /** Every saved one, because a workflow run can still use the code of an earlier build. */
  readonly workflows: OperatorSettings;
}

/** Runs a check for one release and says which one it was about. */
export async function checkFor<A>(
  { name }: Pick<RunningRelease, "name">,
  check: () => A | Promise<A>,
) {
  try {
    return await check();
  } catch (cause) {
    if (!name) throw cause;
    throw new Error(
      `${name} still has to run, but it cannot start on the new Runtime. ${cause instanceof Error ? cause.message : String(cause)} Keep the settings and module options it needs until the new release is live. To give a setting a value that only suits the new release, use a new name. If a module fixes the name, the value has to suit both releases for one deployment.`,
      { cause },
    );
  }
}

interface RuntimeOnlySettings {
  /** How the names of these settings start in the modules of these releases. */
  readonly runtimeOnly: readonly string[];
  /** The names that the live Runtime has. */
  readonly held: readonly string[];
}

/**
 * Selects the settings that these releases read. A saved value stays until the operator
 * clears it with an empty one, because a rollback can need it again. The values that are saved
 * never include a Runtime-only one.
 */
export async function selectSettings(
  mode: Settings["mode"],
  saved: OperatorSettings,
  given: OperatorSettings,
  releases: readonly RunningRelease[],
  { build, live }: { readonly build: ReleaseBuild; readonly live: ReleaseBuild | undefined },
  { runtimeOnly, held }: RuntimeOnlySettings,
) {
  const all = Object.entries({ ...saved, ...given }).filter(([, value]) => value !== "");
  const moves = ([name]: readonly [string, string]) =>
    runtimeOnly.some((prefix) => name.startsWith(prefix));
  const moved = Object.fromEntries(mode === "simulated" ? [] : all.filter(moves));
  const settings = Object.fromEntries(all.filter((setting) => !moves(setting)));
  const installed = releases.flatMap(({ config: { modules = [] } }) =>
    modules.map(({ id }) => settingPrefix(id)),
  );
  const providers = {
    mode,
    settings: Object.fromEntries(
      releases.flatMap(({ config }) => Object.entries(moduleSettings({ mode, settings, config }))),
    ),
  };
  const site = operatorSettings(build, settings, mode);
  // Its workflow code gets the new values a moment before its pages are replaced.
  if (live?.workflows?.length)
    await checkFor({ name: "The live release" }, () => operatorSettings(live, settings, mode));
  const used = { ...site, ...providers.settings };
  const values = Object.fromEntries(
    Object.entries(settings).filter(
      ([name]) => Object.hasOwn(saved, name) || Object.hasOwn(used, name),
    ),
  );
  const workflows = Object.fromEntries(
    Object.entries(values).filter(([name]) => name.startsWith(settingPrefix("site"))),
  );
  return {
    providers,
    own: { site, workflows } satisfies OwnSettings,
    values,
    moved,
    // A rollback can need one that no release reads now. The record has the ordinary ones.
    kept: held.filter(
      (name) =>
        given[name] !== "" &&
        !Object.hasOwn(moved, name) &&
        (moves([name, ""]) || !installed.some((prefix) => name.startsWith(prefix))),
    ),
  };
}
