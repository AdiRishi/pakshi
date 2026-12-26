import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  notNow: "ईमेल अभी नहीं भेजा जा सका। एक मिनट बाद फिर कोशिश करें।",
});
