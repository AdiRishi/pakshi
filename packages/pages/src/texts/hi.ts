import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const hi = translation<typeof en>()({
  done: "हो गया",
  goOn: "आगे बढ़ें",
  optional: "ज़रूरी नहीं",
  checkAgain: "कृपया इसे फिर से देखें।",
  elsewhere: "यह फ़ॉर्म यहाँ काम नहीं करेगा",
  elsewhereWhy:
    "इसे किसी दूसरी वेबसाइट से भेजा गया, या आपका ब्राउज़र यह छिपाता है कि यह कहाँ से आया। इसी वेबसाइट पर पेज खोलें और फिर कोशिश करें।",
  failed: "यह नहीं हो पाया",
  failedWhy: "ग़लती हमारी तरफ़ है। कुछ मिनट बाद फिर कोशिश करें।",
  closed: "इस वेबसाइट का डेटा वापस लाया जा रहा है। कृपया कुछ मिनट बाद फिर कोशिश करें।",
});
