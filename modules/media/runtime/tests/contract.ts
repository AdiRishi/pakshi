import type { ModuleOperations } from "@repo/media-contract/staff";

import type media from "../src/index.ts";

type Implemented = NonNullable<(typeof media)["handlers"]>["staff"];

/** Fails to compile if the staff client's types promise something the module does not do. */
export const promised = (implemented: Implemented): ModuleOperations => implemented;
