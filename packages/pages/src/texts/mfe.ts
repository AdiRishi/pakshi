import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  done: "Fini",
  goOn: "Kontigne",
  optional: "pa oblize",
  checkAgain: "Get sa ankor enn fwa.",
  elsewhere: "Sa form-la pa kapav servi isi",
  elsewhereWhy:
    "Li finn sorti depi enn lot sit, ouswa ou navigater kasiet kot li sorti. Ouver paz-la lor sa sit-la ek sey ankor.",
  failed: "Sa pa finn marse",
  failedWhy: "Fot-la pou nou. Sey ankor dan detrwa minit.",
  soon: "Sa sit-la pe revini dan enn ti moman. Sey ankor.",
  closed: "Pe remet bann done sa sit-la. Sey ankor dan detrwa minit.",
});
