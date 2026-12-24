import type { ModuleOperations } from "@repo/content-contract/staff";

import type content from "../src/index.ts";

type Implemented = NonNullable<(typeof content)["handlers"]>["staff"];

/** Fails to compile if the staff client's types promise something the module does not do. */
export const promised = (implemented: Implemented): ModuleOperations => implemented;
