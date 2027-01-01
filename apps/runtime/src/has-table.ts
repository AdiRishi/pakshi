import type { SiteStorage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { SiteObject } from "./bindings.ts";

/** For what is asked before the first deployment has made the tables. */
export const tableExists = ({ sql }: Pick<SiteStorage, "sql">, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?", name).toArray().length >
  0;

export const hasTable = (name: string) =>
  Effect.map(SiteObject, ({ storage }) => tableExists(storage, name));
