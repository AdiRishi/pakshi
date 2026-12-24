import type { ModuleOperations } from "@repo/data-contract/staff";

import type data from "../src/index.ts";

type Implemented = NonNullable<(typeof data)["handlers"]>["staff"];

/** Fails to compile if the staff client's types promise something the module does not do. */
export const promised = (implemented: Implemented): ModuleOperations => implemented;
