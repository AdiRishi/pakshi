import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const ar = translation<typeof en>()({
  "file.full": "لا توجد مساحة كافية لهذا الملف. جرّب ملفًا أصغر أو اطلب مساحة إضافية من مالك الموقع.",
  "file.unavailable": "تعذّر التحقق من مساحة التخزين. حاول لاحقًا.",
  "file.empty": "هذا الملف فارغ.",
  "file.kind": "نوع هذا الملف {kind}. استخدم {allowed}.",
  "file.tooLarge": "حجم هذا الملف أكبر من {size} ميغابايت.",
  "file.tooLargeAtOnce": "هذا الملف أكبر من أن يُرسل دفعة واحدة.",
  "image.damaged": "هذه الصورة تالفة.",
  "image.heic": "لا تعرض المتصفحات صور HEIC. حوّلها إلى JPEG أولًا.",
  "image.kinds": "استخدم صورة JPEG أو PNG أو WebP أو GIF أو AVIF.",
  "image.none": "هذا ليس صورة، أو أنه تالف.",
  "image.tooLong": "هذه الصورة أطول من {pixels} بكسل. صغّرها.",
});
