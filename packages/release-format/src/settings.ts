import { Buffer } from "node:buffer";

import { selectSiteSettings, siteSettingName } from "@repo/protocol";

import type { ReleaseBuild } from "./build.ts";

type Values = Readonly<Record<string, string | undefined>>;

/** Short text such as a sender name, and an address without a path, can be public too. */
function isPrivate(type: string, value: string) {
  if (type === "url") return URL.parse(value)?.origin !== value.replace(/\/$/u, "");
  return type === "text" && value.length >= 12;
}

/**
 * Refuses a build that contains the value of one of its settings, as it is or as it would be
 * written in source. Run it on a new build only, because a saved one cannot be edited.
 */
export function refuseExposedSettings(build: Omit<ReleaseBuild, "id">, values: Values) {
  const files = [
    ...build.modules,
    ...build.assets,
    ...build.source,
    ...(build.workflows ?? []).map(({ name, bytes }) => ({
      path: `src/workflows/${name}.ts`,
      bytes,
    })),
  ];
  for (const [name, type] of Object.entries(build.settings ?? {})) {
    const value = values[siteSettingName(name)];
    if (!value || !isPrivate(type, value)) continue;
    const forms = [value, JSON.stringify(value).slice(1, -1)];
    const exposed = files.find(({ bytes }) =>
      forms.some((form) => Buffer.from(bytes).includes(form)),
    );
    if (exposed)
      throw new Error(
        `${exposed.path} contains the value of ${siteSettingName(name)}. If it is private, read site.settings.${name} there instead and get a new value. If it is public, keep it in the source and remove the setting.`,
      );
  }
}

/** The operator's values for a site's own code, by their full names. */
export function operatorSettings(
  { settings = {} }: Pick<ReleaseBuild, "settings">,
  values: Values,
  mode: "production" | "simulated",
) {
  try {
    return selectSiteSettings(settings, values);
  } catch (cause) {
    if (mode === "production" || !(cause instanceof Error)) throw cause;
    throw new Error(
      `${cause.message}\nThis is a test environment with values of its own. Use a test key, never the one from production.`,
      { cause },
    );
  }
}
