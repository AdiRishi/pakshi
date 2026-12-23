import * as Schema from "effect/Schema";

import { jobPermissions, permissions } from "./permissions.ts";

export const Grants = Schema.Array(Schema.Literals(permissions)).check(Schema.isUnique());
export const ModuleGrants = Schema.Array(
  Schema.Literals([...permissions, ...jobPermissions]),
).check(Schema.isUnique());
