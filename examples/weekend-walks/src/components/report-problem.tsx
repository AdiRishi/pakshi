import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";

import { audioMessages } from "../audio-messages";
import type { WalkId } from "../audio-walks";
import { reportProblem } from "../listening";
import type { Locale } from "../locale";
import { quietButtonClass } from "./account-fields";

interface ReportProblemProps {
  walk: WalkId;
  locale: Locale;
  onSignedOut: () => void;
}

type ReportState =
  | { status: "idle" | "pending" | "failed" }
  | Exclude<Awaited<ReturnType<typeof reportProblem>>, { status: "forbidden" }>;

export function ReportProblem({ walk, locale, onSignedOut }: ReportProblemProps) {
  const t = audioMessages[locale];
  const hydrated = useHydrated();
  const [checkoutId, setCheckoutId] = useState("");
  const [state, setState] = useState<ReportState>({ status: "idle" });
  const pending = state.status === "pending";

  function report() {
    if (pending) return;
    setState({ status: "pending" });
    reportProblem({ data: { walk, checkoutId } })
      .then((result) => {
        if (result.status === "forbidden") return onSignedOut();
        setState(result);
      })
      .catch(() => setState({ status: "failed" }));
  }

  return (
    <details>
      <summary className="link cursor-pointer py-2.5 font-medium">{t.reportProblem}</summary>
      <div aria-live="polite" className="mt-2">
        {state.status === "reported" ? (
          <output>
            {t.shareReference}
            <strong className="mt-2 block text-xl select-all">{state.reference}</strong>
          </output>
        ) : (
          <form
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              report();
            }}
          >
            <label htmlFor="audio-checkout" className="font-bold">
              {t.checkoutId}
            </label>
            <p id="checkout-hint" className="mt-1 leading-relaxed">
              {t.checkoutHint}
            </p>
            <input
              id="audio-checkout"
              className="mt-3"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="checkout-hint"
              aria-invalid={state.status === "invalid"}
              value={checkoutId}
              readOnly={!hydrated || pending}
              onChange={(event) => {
                setCheckoutId(event.target.value);
                setState({ status: "idle" });
              }}
            />
            {(state.status === "invalid" || state.status === "failed") && (
              <p role="alert" className="mt-2 font-medium text-red-800">
                {state.status === "invalid" ? t.invalidCheckout : t.reportFailed}
              </p>
            )}
            <button type="submit" aria-disabled={pending} className={`mt-3 ${quietButtonClass}`}>
              {pending ? t.reporting : t.getReference}
            </button>
          </form>
        )}
      </div>
    </details>
  );
}
