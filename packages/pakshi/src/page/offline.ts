/** What a visitor reads when no answer came, so nobody can be asked for the words. */
const words = {
  en: {
    broke: "The connection broke off. Please check whether it worked before you try again.",
    formMissing: "This form couldn't load. Please check your connection and reload the page.",
  },
  fr: {
    broke: "La connexion a été coupée. Vérifiez si cela a marché avant de réessayer.",
    formMissing:
      "Ce formulaire n'a pas pu s'afficher. Vérifiez votre connexion et rechargez la page.",
  },
  hi: {
    broke: "कनेक्शन टूट गया। दोबारा कोशिश करने से पहले देख लें कि यह हो गया या नहीं।",
    formMissing: "यह फ़ॉर्म नहीं खुल पाया। अपना कनेक्शन देखें और पेज फिर से खोलें।",
  },
  mfe: {
    broke: "Koneksion finn koupe. Get si li finn marse avan ki ou reesey.",
    formMissing: "Sa form-la pa finn kapav ouver. Get ou koneksion ek rouver paz-la.",
  },
  ar: {
    broke: "انقطع الاتصال. يرجى التحقق مما إذا كان الأمر قد نجح قبل المحاولة مرة أخرى.",
    formMissing: "تعذّر تحميل هذا النموذج. يرجى التحقق من اتصالك وإعادة تحميل الصفحة.",
  },
};

const isKnown = (language: string): language is keyof typeof words =>
  Object.hasOwn(words, language);

function inLanguageOfPage() {
  const language = document.documentElement.lang.toLowerCase().split("-")[0] ?? "";
  return words[isKnown(language) ? language : "en"];
}

export const connectionBroke = () => inLanguageOfPage().broke;
export const formMissing = () => inLanguageOfPage().formMissing;
