import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  amount: "{currency} में रकम लिखें, हज़ार के बीच कोई चिह्न लगाए बिना, जैसे 1250।",
  amountEach: "हर मुद्रा के लिए रकम लिखें।",
  at: "{place}: {why}",
  atIn: "{place} ({language}): {why}",
  date: "तारीख चुनें।",
  decimals: "दशमलव के बाद ज़्यादा से ज़्यादा {most} अंक लिखें।",
  email: "ईमेल पता लिखें, जैसे asha@example.com।",
  fileGone: "यह फ़ाइल अब नहीं है। इसे फिर से चुनें।",
  letters: "अक्षर या अंक इस्तेमाल करें।",
  noPicture: "एक तस्वीर चुनें, या यह हिस्सा हटा दें।",
  notHere: "इसका इस्तेमाल यहाँ नहीं किया जा सकता।",
  number: "एक संख्या लिखें, हज़ार के बीच कोई चिह्न लगाए बिना, जैसे 1250।",
  option: "दिए गए विकल्पों में से एक चुनें।",
  phone: "फ़ोन नंबर लिखें।",
  required: "कृपया इसे भरें।",
  skippedTime: "दूसरा समय चुनें। घड़ी बदलने की वजह से यह समय उस दिन आता ही नहीं।",
  subtitles: "इस फ़ाइल में सबटाइटल नहीं हैं। ऐसी फ़ाइल चुनें जिसके नाम के आख़िर में .vtt या .srt हो।",
  time: "समय लिखें, जैसे 18:30।",
  tooFew: "कम से कम {least} जोड़ें। अभी {has} हैं।",
  tooFewNone: "कम से कम {least} जोड़ें। अभी एक भी नहीं है।",
  tooLarge: "यह {most} से ज़्यादा नहीं हो सकता।",
  tooLong: "ज़्यादा से ज़्यादा {most} अक्षर लिखें। अभी {has} हैं।",
  tooMany: "ज़्यादा से ज़्यादा {most} रखें। अभी {has} हैं।",
  tooSmall: "यह {least} से कम नहीं हो सकता।",
  url: "वेब पता लिखें, जैसे https://example.com।",
  wholeNumber: "पूर्ण संख्या लिखें, बिना दशमलव के।",
  yes: "हाँ",
  no: "नहीं",
});
