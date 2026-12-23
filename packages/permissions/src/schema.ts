import * as Schema from "effect/Schema";

import { permissions } from "./permissions.ts";

export const Grants = Schema.Array(Schema.Literals(permissions)).check(Schema.isUnique());
