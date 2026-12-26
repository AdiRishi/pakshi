import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  tooMany: "आपने बहुत ज़्यादा ईमेल माँगे हैं। बाद में फिर कोशिश करें।",
  notNow: "ईमेल अभी नहीं भेजा जा सका। एक मिनट बाद फिर कोशिश करें।",
});
