import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const ar = translation<typeof en>()({
  done: "تم",
  goOn: "متابعة",
  optional: "اختياري",
  checkAgain: "يرجى مراجعة ما يلي.",
  elsewhere: "لا يمكن استخدام هذا النموذج هنا",
  elsewhereWhy: "أُرسل من موقع آخر، أو أن متصفحك يخفي مصدره. افتح الصفحة في هذا الموقع وحاول مجددًا.",
  failed: "لم ينجح ذلك",
  failedWhy: "الخطأ من جهتنا. حاول مجددًا بعد بضع دقائق.",
  soon: "سيعود هذا الموقع بعد لحظات. يُرجى المحاولة مجددًا.",
  closed: "تجري استعادة بيانات هذا الموقع. يُرجى المحاولة مجددًا بعد بضع دقائق.",
});
