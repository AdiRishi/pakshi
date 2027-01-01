import { writeLine } from "@repo/module/log";
import { recordSearchStart } from "@repo/module/usage";

import { type Bound, type DeploymentBindings, isStandalone } from "./bindings.ts";

export type SearchBindings = DeploymentBindings & Pick<Bound, "AI_SEARCH">;

export function withSearchUsage<Env extends SearchBindings>(env: Env, sql: SqlStorage): Env {
  const { AI_SEARCH: index } = env;
  if (!index || !isStandalone(env)) return env;

  const search: typeof index.search = (input) => {
    const at = Date.now();
    try {
      return index.search(input);
    } finally {
      try {
        recordSearchStart(sql, at);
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
