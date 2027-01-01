import { writeLine } from "@repo/module/log";
import { recordRequest } from "@repo/module/usage";
import { searchTimeout } from "@repo/search/runtime";

import { type Bound, type DeploymentBindings, isStandalone } from "./bindings.ts";

export type SearchBindings = DeploymentBindings & Pick<Bound, "AI_SEARCH" | "HOSTED_SEARCH">;

export function withSearchUsage<Env extends SearchBindings>(env: Env, sql: SqlStorage): Env {
  const { AI_SEARCH: index } = env;
  if (!index || env.SIMULATED) return env;
  const standalone = isStandalone(env);
  const { VERSION, HOSTED_SEARCH } = env;
  const hosted = VERSION && "search" in VERSION && VERSION.search && HOSTED_SEARCH;

  const search = async (input: Parameters<typeof index.search>[0], deadline?: number) => {
    if (!standalone) {
      const result = hosted && (await hosted.search(input, deadline ?? Date.now() + searchTimeout));
      if (!result) throw new Error("The host could not authorize remote search.");
      return result;
    }
    const at = Date.now();
    try {
      return index.search(input);
    } finally {
      try {
        recordRequest("search.remote", sql, at);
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
