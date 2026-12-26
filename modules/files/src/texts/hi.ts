import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  "file.empty": "यह फ़ाइल ख़ाली है।",
  "file.kind": "यह फ़ाइल {kind} है। {allowed} इस्तेमाल करें।",
  "file.tooLarge": "यह फ़ाइल {size} MB से बड़ी है।",
  "file.tooLargeAtOnce": "यह फ़ाइल एक बार में भेजने के लिए बहुत बड़ी है।",
  "image.damaged": "यह तस्वीर ख़राब है।",
  "image.heic": "ब्राउज़र HEIC तस्वीरें नहीं दिखा सकते। पहले इसे JPEG में बदलें।",
  "image.kinds": "JPEG, PNG, WebP, GIF या AVIF तस्वीर इस्तेमाल करें।",
  "image.none": "यह तस्वीर नहीं है, या ख़राब है।",
  "image.tooLong": "यह तस्वीर {pixels} पिक्सेल से लंबी है। इसे छोटा करें।",
});
