import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  "account.has": 'यह अकाउंट तब तक डिलीट नहीं किया जा सकता जब तक "{collection}" में इसका कुछ है।',
  "account.needed":
    'यह अकाउंट तब तक डिलीट नहीं किया जा सकता जब तक "{collection}" को इसकी किसी चीज़ की ज़रूरत है।',
  atLeastOne: '"{field}" कम से कम 1 होना चाहिए।',
  choiceGone: '"{field}" में चुनी गई चीज़ अब नहीं है, या पब्लिश नहीं की गई है। फिर से चुनें।',
  duplicate: 'इसी "{fields}" के साथ एक रिकॉर्ड पहले से मौजूद है, या कोई अभी इसका पेमेंट कर रहा है।',
  mustBeAfter: '"{later}", "{earlier}" के बाद होना चाहिए।',
  stillNeeded: "{collection} को इसकी अभी ज़रूरत है। पहले इसे वहाँ से हटाएँ।",
  "range.below": '"{field}" {limit} से नीचे नहीं जा सकता।',
  "range.above": '"{field}" {limit} से ऊपर नहीं जा सकता।',
  "full.any": "{collection} में पर्याप्त जगह नहीं है।",
  "full.anyThen": "{collection} में उस समय पर्याप्त जगह नहीं है।",
  "full.choice": '{collection} में इस "{field}" के लिए पर्याप्त जगह नहीं है।',
  "full.choiceThen": '{collection} में उस समय इस "{field}" के लिए पर्याप्त जगह नहीं है।',
  "full.rule": '{collection} में "{rule}" के लिए पर्याप्त जगह नहीं है।',
  "full.ruleThen": '{collection} में उस समय "{rule}" के लिए पर्याप्त जगह नहीं है।',
  "preview.only": "यह सिर्फ़ प्रीव्यू है",
  "preview.onlyWhy":
    "आपने जो किया वह यहाँ काम नहीं करता। प्रीव्यू में कुछ भी सेव या भेजा नहीं जाता, और कोई भुगतान नहीं होता।",
  back: "वापस जाएँ",
  "preview.over": "यह प्रीव्यू अब नहीं खुलेगा",
  "preview.overWhy": "इसका लिंक एक ही बार, एक ही ब्राउज़र में खुलता है। प्रीव्यू को Studio से फिर खोलें।",
  "form.title": "यह भेजा नहीं गया",
  "form.check": "इसे ठीक करके फिर भेजें।",
  "form.elsewhere": "यह फ़ॉर्म किसी दूसरी वेबसाइट से भेजा गया था।",
  "form.trap": "छिपा हुआ बॉक्स ख़ाली छोड़ें और फिर भेजें।",
  "form.tooFast": "यह बहुत जल्दी आ गया। कृपया फिर भेजें।",
  "form.tooOften": "आपके नेटवर्क से यह बहुत बार भेजा गया है। थोड़ी देर बाद कोशिश करें।",
  "form.tooLarge": "ये फ़ाइलें बहुत बड़ी हैं। छोटी फ़ाइलें चुनें।",
  "form.unreadable": "इसे पढ़ा नहीं जा सका। वापस जाकर फिर भेजें।",
  "form.preview": "यह सिर्फ़ प्रीव्यू है, इसलिए कुछ नहीं भेजा गया।",
  "form.gone": "यह फ़ॉर्म अब यहाँ नहीं है।",
  "form.another": "कोई दूसरा चुनें।",
});
