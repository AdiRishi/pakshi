import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const ar = translation<typeof en>()({
  notNow: "تعذّر إرسال البريد الإلكتروني الآن. حاول مجددًا بعد دقيقة.",
});
