import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const ar = translation<typeof en>()({
  tooMany: "طلبت عددًا كبيرًا من رسائل البريد الإلكتروني. حاول مجددًا لاحقًا.",
  notNow: "تعذّر إرسال البريد الإلكتروني الآن. حاول مجددًا بعد دقيقة.",
});
