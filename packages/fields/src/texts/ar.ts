import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const ar = translation<typeof en>()({
  amount: "اكتب مبلغًا بعملة {currency} من دون أي علامة بين الآلاف، مثل 1250.",
  amountEach: "اكتب مبلغًا لكل عملة.",
  at: "{place}: {why}",
  atIn: "{place} ({language}): {why}",
  date: "اختر تاريخًا.",
  decimals: "استخدم {most} من الخانات العشرية على الأكثر.",
  email: "اكتب بريدًا إلكترونيًا، مثل asha@example.com.",
  fileGone: "لم يعد هذا الملف موجودًا. اختره من جديد.",
  letters: "استخدم حروفًا أو أرقامًا.",
  noPicture: "اختر صورة، أو احذف هذا الجزء.",
  notHere: "لا يمكن استخدام هذا هنا.",
  number: "اكتب رقمًا من دون أي علامة بين الآلاف، مثل 1250.",
  option: "اختر أحد الخيارات.",
  phone: "اكتب رقم هاتف.",
  required: "يرجى ملء هذا الحقل.",
  skippedTime: "اختر وقتًا آخر. هذا الوقت غير موجود بسبب تغيير الساعة.",
  subtitles: "لا توجد ترجمة نصية في هذا الملف. اختر ملفًا ينتهي بـ .vtt أو .srt.",
  time: "اكتب وقتًا، مثل 18:30.",
  tooFew: "أضف {least} على الأقل. يوجد الآن {has}.",
  tooFewNone: "أضف {least} على الأقل. لا يوجد شيء بعد.",
  tooLarge: "لا يمكن أن يزيد هذا عن {most}.",
  tooLong: "استخدم {most} من الأحرف على الأكثر. يوجد الآن {has}.",
  tooMany: "أبقِ {most} على الأكثر. يوجد الآن {has}.",
  tooSmall: "لا يمكن أن يقل هذا عن {least}.",
  url: "اكتب عنوان موقع، مثل https://example.com.",
  wholeNumber: "اكتب عددًا صحيحًا.",
  yes: "نعم",
  no: "لا",
});
