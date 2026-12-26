import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  noRefund:
    "Ce bouton ne peut pas rembourser. Quelqu'un qui peut rembourser peut le faire sous « Paiements ».",
});
