import { writeLine } from "@repo/module/log";
import { recordLocalSearch } from "@repo/module/usage";

import type { Bound } from "./bindings.ts";

export type SearchBindings = Pick<
  Bound,
  "AI_SEARCH" | "VERSION" | "SIMULATED" | "DEPLOYERS" | "CANDIDATE"
>;

export function withSearchUsage<Env extends SearchBindings>(env: Env, sql: SqlStorage): Env {
  const { AI_SEARCH: index, VERSION: version } = env;
  // Only a standalone upload has native Worker metadata. Older hosted versions have just an ID.
  if (
    !index ||
    env.SIMULATED ||
    env.DEPLOYERS ||
    env.CANDIDATE ||
    !version ||
    "search" in version ||
    !("timestamp" in version) ||
    !version.id ||
    typeof version.tag !== "string" ||
    !Number.isFinite(Date.parse(version.timestamp))
  )
    return env;

  const search: typeof index.search = (input) => {
    const at = Date.now();
    try {
      return index.search(input);
    } finally {
      try {
        recordLocalSearch(sql, at);
      } catch {
        writeLine("warn", { what: "Couldn't record a remote search", request: null });
      }
    }
  };

  return {
    ...env,
    AI_SEARCH: new Proxy(index, {
      get(target, name) {
        if (name === "search") return search;
        const value: unknown = Reflect.get(target, name);
        return value instanceof Function ? value.bind(target) : value;
      },
    }),
  };
}
