import { visitorTexts } from "./catalogue.ts";

/** What the browser can show without asking the Runtime for the words. */
export const offline = visitorTexts("browser", {
  en: {
    checking: "Checking your submission…",
    rejected: "Verification failed or expired. Submit again for a new check.",
    unavailable: "Verification is unavailable. Please try again shortly.",
    scriptsRequired: "Enable JavaScript to submit this form or contact the site directly.",
    signInFirst:
      "Sign in before filling out this form. Your answers may be lost if you sign in later.",
    signInTab: "Open a new tab to sign in, then return here to submit this form.",
    retry: "Please try again in a moment.",
    pageFailed: "This page couldn't be shown. The number for the log is {id}.",
    broke: "The connection broke off. Please check whether it worked before you try again.",
    formMissing: "This form couldn't load. Please check your connection and reload the page.",
  },
  fr: {
    checking: "Vérification en cours…",
    rejected: "La vérification a échoué ou a expiré. Envoyez à nouveau le formulaire.",
    unavailable: "La vérification est indisponible. Réessayez dans un instant.",
    scriptsRequired:
      "Activez JavaScript pour envoyer ce formulaire ou contactez le site directement.",
    signInFirst:
      "Connectez-vous avant de remplir ce formulaire. Sinon, vous risquez de perdre vos réponses.",
    signInTab: "Connectez-vous dans un nouvel onglet, puis revenez ici pour envoyer ce formulaire.",
    retry: "Veuillez réessayer dans un instant.",
    pageFailed: "Impossible d'afficher cette page. Le numéro à nous indiquer est {id}.",
    broke: "La connexion a été coupée. Vérifiez si cela a marché avant de réessayer.",
    formMissing:
      "Ce formulaire n'a pas pu s'afficher. Vérifiez votre connexion et rechargez la page.",
  },
  hi: {
    checking: "जाँच हो रही है…",
    rejected: "जाँच विफल हुई या समय पूरा हो गया। फिर से भेजें।",
    unavailable: "अभी जाँच नहीं हो पा रही है। थोड़ी देर बाद फिर कोशिश करें।",
    scriptsRequired: "फ़ॉर्म भेजने के लिए JavaScript चालू करें या सीधे साइट से संपर्क करें।",
    signInFirst: "फ़ॉर्म भरने से पहले साइन इन करें। बाद में साइन इन करने पर आपके जवाब खो सकते हैं।",
    signInTab: "नए टैब में साइन इन करें। फिर यहाँ वापस आकर फ़ॉर्म भेजें।",
    retry: "कृपया थोड़ी देर में फिर कोशिश करें।",
    pageFailed: "यह पेज नहीं खुल पाया। हमें यह नंबर बताएं: {id}।",
    broke: "कनेक्शन टूट गया। दोबारा कोशिश करने से पहले देख लें कि यह हो गया या नहीं।",
    formMissing: "यह फ़ॉर्म नहीं खुल पाया। अपना कनेक्शन देखें और पेज फिर से खोलें।",
  },
  mfe: {
    checking: "Pe fer verifikasion…",
    rejected: "Verifikasion inn rate ouswa letan inn fini. Avoy li ankor.",
    unavailable: "Verifikasion pa disponib. Reesey dan enn ti moman.",
    scriptsRequired: "Aktiv JavaScript pou avoy sa form-la ouswa kontakte sit-la direk.",
    signInFirst:
      "Konekte avan ou ranpli sa form-la. Si ou konekte apre, ou kapav perdi ou bann repons.",
    signInTab: "Konekte dan enn nouvo onglet, apre retourn isi pou avoy sa form-la.",
    retry: "Reesey ankor dan enn ti moman.",
    pageFailed: "Pa finn kapav afis sa paz-la. Donn nou sa nimero-la: {id}.",
    broke: "Koneksion finn koupe. Get si li finn marse avan ki ou reesey.",
    formMissing: "Sa form-la pa finn kapav ouver. Get ou koneksion ek rouver paz-la.",
  },
  ar: {
    checking: "جارٍ التحقق…",
    rejected: "فشل التحقق أو انتهت صلاحيته. أعد الإرسال للتحقق مجددًا.",
    unavailable: "التحقق غير متاح الآن. حاول مرة أخرى بعد قليل.",
    scriptsRequired: "فعّل JavaScript لإرسال النموذج أو تواصل مع الموقع مباشرة.",
    signInFirst: "سجّل الدخول قبل ملء هذا النموذج. قد تفقد إجاباتك إذا سجّلت الدخول لاحقًا.",
    signInTab: "سجّل الدخول في علامة تبويب جديدة، ثم عُد إلى هنا لإرسال النموذج.",
    retry: "يرجى المحاولة مرة أخرى بعد قليل.",
    pageFailed: "تعذّر عرض هذه الصفحة. يرجى إبلاغنا بهذا الرقم: {id}.",
    broke: "انقطع الاتصال. يرجى التحقق مما إذا كان الأمر قد نجح قبل المحاولة مرة أخرى.",
    formMissing: "تعذّر تحميل هذا النموذج. يرجى التحقق من اتصالك وإعادة تحميل الصفحة.",
  },
});
