import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  tooMany: "Ou finn demann tro boukou imel. Sey ankor pli tar.",
  notNow: "Imel-la pa finn kapav ale aster-la. Sey ankor dan enn minit.",
});
