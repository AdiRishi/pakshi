import { useConsent } from "pakshi/react";
import { type ReactNode, useId, useRef } from "react";

import { plain, quiet } from "./parts";

const words = {
  en: {
    question: "May we use cookies to see how visitors use this site?",
    no: "No",
    yes: "Yes",
    later: "Later",
    change: "Cookie settings",
    load: "Load",
    hide: "Hide",
  },
  fr: {
    question: "Pouvons-nous utiliser des cookies pour savoir comment vous utilisez ce site ?",
    no: "Non",
    yes: "Oui",
    later: "Plus tard",
    change: "Gérer les cookies",
    load: "Afficher",
    hide: "Masquer",
  },
  hi: {
    question: "क्या हम यह समझने के लिए कुकी का इस्तेमाल कर सकते हैं कि लोग इस साइट का इस्तेमाल कैसे करते हैं?",
    no: "नहीं",
    yes: "हाँ",
    later: "बाद में",
    change: "कुकी की सेटिंग",
    load: "दिखाएँ",
    hide: "छिपाएँ",
  },
  mfe: {
    question: "Eski nou kapav servi bann cookies pou konpran kouma bann viziter servi sa sit-la?",
    no: "Non",
    yes: "Wi",
    later: "Plitar",
    change: "Swazir bann cookies",
    load: "Montre",
    hide: "Kasiet",
  },
  ar: {
    question: "هل تسمح لنا باستخدام ملفات تعريف الارتباط لمعرفة كيف يستخدم الزوار هذا الموقع؟",
    no: "لا",
    yes: "نعم",
    later: "لاحقًا",
    change: "إعدادات ملفات تعريف الارتباط",
    load: "عرض",
    hide: "إخفاء",
  },
};

type ConsentProps = { readonly children: ReactNode } & (
  | {
      /** Put this once in your footer. Load the script inside the child, only when it mounts. */
      readonly for: "statistics";
      /** Name the service, what it does and link to your privacy notice here. */
      readonly question?: ReactNode;
    }
  | {
      /** Allow just this video or map, here on the page. */
      readonly for: "media";
      /** Say what it is and where it comes from, as in "Our first concert on YouTube". */
      readonly name: string;
    }
);

export function Consent(props: ConsentProps) {
  return <Choice key={props.for === "media" ? "media:" + props.name : "statistics"} {...props} />;
}

function Choice(props: ConsentProps) {
  const { language, allowed, asking, setAsking, choose } = useConsent(props.for);
  const change = useRef<HTMLButtonElement>(null);
  const question = useId();
  const tag = new Intl.Locale(language).language;
  const text =
    tag === "fr" || tag === "hi" || tag === "mfe" || tag === "ar" ? words[tag] : words.en;
  if (props.for === "media")
    return (
      <div data-block="consent" className="grid justify-items-start gap-3">
        <button type="button" className={quiet} onClick={() => choose(allowed ? "no" : "yes")}>
          <span>
            {allowed ? text.hide : text.load} <bdi>{props.name}</bdi>
          </span>
        </button>
        {allowed && props.children}
      </div>
    );

  function close(answer?: "yes" | "no") {
    if (answer) choose(answer);
    else setAsking(false);
    change.current?.focus({ preventScroll: true });
  }

  const escape = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") close();
  };

  return (
    <div data-block="consent">
      <button
        type="button"
        className={plain}
        ref={change}
        aria-expanded={asking}
        onClick={() => setAsking(!asking)}
      >
        {text.change}
      </button>
      {asking && (
        <section
          aria-labelledby={question}
          className="border-border fixed inset-x-3 bottom-3 z-50 mx-auto grid max-h-[45dvh] max-w-md gap-3 overflow-auto rounded-lg border bg-[var(--background,Canvas)] p-4 text-start text-base text-[color:var(--foreground,CanvasText)] shadow-lg"
        >
          <p className="m-0" id={question}>
            {props.question ?? text.question}
          </p>
          <div className="grid grid-cols-[1fr_1fr_auto] gap-3">
            <button type="button" className={quiet} onKeyDown={escape} onClick={() => close("no")}>
              {text.no}
            </button>
            <button type="button" className={quiet} onKeyDown={escape} onClick={() => close("yes")}>
              {text.yes}
            </button>
            <button type="button" className={plain} onKeyDown={escape} onClick={() => close()}>
              {text.later}
            </button>
          </div>
        </section>
      )}
      {allowed && props.children}
    </div>
  );
}
