/** What a visitor reads when no answer came, so nobody can be asked for the words. */
const words = {
  en: "The connection broke off. Please check whether it worked before you try again.",
  fr: "La connexion a été coupée. Vérifiez si cela a marché avant de réessayer.",
  hi: "कनेक्शन टूट गया। दोबारा कोशिश करने से पहले देख लें कि यह हो गया या नहीं।",
  mfe: "Koneksion finn koupe. Get si li finn marse avan ki ou reesey.",
  ar: "انقطع الاتصال. يرجى التحقق مما إذا كان الأمر قد نجح قبل المحاولة مرة أخرى.",
};

const isKnown = (language: string): language is keyof typeof words =>
  Object.hasOwn(words, language);

export function connectionBroke() {
  const language = document.documentElement.lang.toLowerCase().split("-")[0] ?? "";
  return words[isKnown(language) ? language : "en"];
}
