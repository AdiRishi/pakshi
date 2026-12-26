import { visitorTexts } from "./catalogue.ts";

/** What a visitor reads when no answer came, so nobody can be asked for the words. */
export const offline = visitorTexts("browser", {
  en: {
    retry: "Please try again in a moment.",
    pageFailed: "This page couldn't be shown. The number for the log is {id}.",
    broke: "The connection broke off. Please check whether it worked before you try again.",
    formMissing: "This form couldn't load. Please check your connection and reload the page.",
  },
  fr: {
    retry: "Veuillez réessayer dans un instant.",
    pageFailed: "Impossible d'afficher cette page. Le numéro à nous indiquer est {id}.",
    broke: "La connexion a été coupée. Vérifiez si cela a marché avant de réessayer.",
    formMissing:
      "Ce formulaire n'a pas pu s'afficher. Vérifiez votre connexion et rechargez la page.",
  },
  hi: {
    retry: "कृपया थोड़ी देर में फिर कोशिश करें।",
    pageFailed: "यह पेज नहीं खुल पाया। हमें यह नंबर बताएं: {id}।",
    broke: "कनेक्शन टूट गया। दोबारा कोशिश करने से पहले देख लें कि यह हो गया या नहीं।",
    formMissing: "यह फ़ॉर्म नहीं खुल पाया। अपना कनेक्शन देखें और पेज फिर से खोलें।",
  },
  mfe: {
    retry: "Reesey ankor dan enn ti moman.",
    pageFailed: "Pa finn kapav afis sa paz-la. Donn nou sa nimero-la: {id}.",
    broke: "Koneksion finn koupe. Get si li finn marse avan ki ou reesey.",
    formMissing: "Sa form-la pa finn kapav ouver. Get ou koneksion ek rouver paz-la.",
  },
  ar: {
    retry: "يرجى المحاولة مرة أخرى بعد قليل.",
    pageFailed: "تعذّر عرض هذه الصفحة. يرجى إبلاغنا بهذا الرقم: {id}.",
    broke: "انقطع الاتصال. يرجى التحقق مما إذا كان الأمر قد نجح قبل المحاولة مرة أخرى.",
    formMissing: "تعذّر تحميل هذا النموذج. يرجى التحقق من اتصالك وإعادة تحميل الصفحة.",
  },
});
