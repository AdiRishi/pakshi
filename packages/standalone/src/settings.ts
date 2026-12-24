import type { RuntimeConfig } from "@repo/module-plan";
import { settingPrefix } from "@repo/protocol";
import { checkProviders } from "@repo/publish-worker";
import { operatorSettings, type ReleaseBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";

/** The operator's choices for one site. */
export const Settings = Schema.Struct({
  mode: Schema.Literals(["production", "simulated"]),
  /** `PAKSHI_*` settings by their full names. */
  values: Schema.Record(Schema.String, Schema.String),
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

/**
 * Selects the settings that these releases read. A saved value stays until the operator
 * clears it with an empty one, because a rollback can need it again.
 */
export async function selectSettings(
  mode: Settings["mode"],
  saved: OperatorSettings,
  given: OperatorSettings,
  releases: readonly RunningRelease[],
  { build, live }: { readonly build: ReleaseBuild; readonly live: ReleaseBuild | undefined },
) {
  const settings = Object.fromEntries(
    Object.entries({ ...saved, ...given }).filter(([, value]) => value !== ""),
  );
  let providers: ReturnType<typeof checkProviders> = { mode, settings: {} };
  for (const release of releases) {
    const { config } = release;
    const needed = await checkFor(release, () => checkProviders({ mode, settings, config }));
    providers = {
      ...providers,
      ...needed,
      settings: { ...providers.settings, ...needed.settings },
    };
  }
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
  return { providers, own: { site, workflows } satisfies OwnSettings, values };
}
