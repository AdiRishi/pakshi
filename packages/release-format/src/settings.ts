import { Buffer } from "node:buffer";

import { selectSiteSettings, siteSettingName, type SiteSettings } from "@repo/protocol";

import type { ReleaseBuild } from "./build.ts";

type Values = Readonly<Record<string, string | undefined>>;

/** Short text such as a sender name, and an address without a path, can be public too. */
function isPrivate(type: string, value: string) {
  if (type === "url") return URL.parse(value)?.origin !== value.replace(/\/$/u, "");
  return type === "text" && value.length >= 12;
}

/** Refuses a build that contains the value of one of its settings. */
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
    const exposed = files.find(({ bytes }) => Buffer.from(bytes).includes(value));
    if (exposed)
      throw new Error(
        `${exposed.path} contains the value of ${siteSettingName(name)}. Read site.settings.${name} there instead, and replace the value if it was ever shared.`,
      );
  }
}

/** The operator's values for a site's own code, by their full names. */
export function operatorSettings(
  build: ReleaseBuild,
  values: Values,
  mode: "production" | "simulated",
) {
  const selected = select(build.settings ?? {}, values, mode);
  refuseExposedSettings(build, selected);
  return selected;
}

function select(declared: SiteSettings, values: Values, mode: "production" | "simulated") {
  try {
    return selectSiteSettings(declared, values);
  } catch (cause) {
    if (mode === "production" || !(cause instanceof Error)) throw cause;
    throw new Error(
      `${cause.message}\nThis is a test environment with values of its own. Use a test key, never the one from production.`,
      { cause },
    );
  }
}
