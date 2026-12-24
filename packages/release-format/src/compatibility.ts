import * as Schema from "effect/Schema";

/**
 * Each date that a site could be built with. Add a new one at the end and never remove one, or the
 * CLI can't read the builds of existing sites, not even to deploy a new one over them.
 */
const dates = ["2026-12-01"] as const;

/** Cloudflare runs a site as it would have on this date, so a build keeps the one it has. */
export const CompatibilityDate = Schema.Literals(dates).annotate({
  message: `Use one of these compatibility dates: ${dates.join(", ")}. If a newer version of Pakshi made this build, update @pakshi/cli.`,
});
export type CompatibilityDate = typeof CompatibilityDate.Type;
