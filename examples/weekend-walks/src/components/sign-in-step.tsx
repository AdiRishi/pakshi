import { type ReactNode, useState } from "react";

import { getVisitor } from "../auth";
import type { Locale } from "../locale";
import { SignIn } from "./sign-in";

interface SignInStepProps {
  locale: Locale;
  title: string;
  hint: string;
  onSignedIn: () => void;
  children?: ReactNode;
}

/** Signs the visitor in without leaving the page they're on. */
export function SignInStep({ locale, title, hint, onSignedIn, children }: SignInStepProps) {
  const [refusals, setRefusals] = useState(0);
  return (
    <div>
      <h2 ref={(heading) => heading?.focus()} tabIndex={-1} className="text-3xl! outline-none">
        {title}
      </h2>
      <p className="mt-3 mb-8 leading-relaxed">{hint}</p>
      <SignIn
        key={refusals}
        locale={locale}
        cookiesBlocked={refusals > 0}
        onVerified={() => {
          getVisitor()
            .then((visitor) => (visitor ? onSignedIn() : setRefusals(refusals + 1)))
            // The page reads the session again, and explains the problem if it still fails.
            .catch(onSignedIn);
        }}
      />
      {children}
    </div>
  );
}
