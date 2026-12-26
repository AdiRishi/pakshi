import type { Bound } from "../src/bindings.ts";
import { open } from "../src/runtime.ts";
import { shell } from "../src/shell.ts";

/** A Runtime Worker as a deployment leaves it while it prepares the next version: with two. */
const both = shell<Bound>({ before: async () => ({ open }), next: async () => ({ open }) });

export default both.Entrance;
export const SiteObject = both.SiteObject;
