import { useState } from "react";

import { type Visitor, signOut } from "../auth";
import type { Messages } from "../messages";
import { Button } from "./button";

interface SignedInProps {
  visitor: Visitor;
  onSignedOut: () => void;
  t: Messages;
}

export function SignedIn({ visitor, onSignedOut, t }: SignedInProps) {
  const [status, setStatus] = useState<"idle" | "pending" | "failed">("idle");
  return (
    <>
      <dl>
        <dt className="text-slate-700">{t.signedInAs}</dt>
        <dd className="mt-1 text-2xl leading-snug font-bold tracking-tight">{visitor.email}</dd>
      </dl>
      {status === "failed" && (
        <p role="alert" className="mt-6 font-medium text-red-800">
          {t.signOutFailed}
        </p>
      )}
      <Button
        type="button"
        pending={status === "pending"}
        className="mt-8"
        onClick={() => {
          if (status === "pending") return;
          setStatus("pending");
          signOut()
            .then(onSignedOut)
            .catch(() => setStatus("failed"));
        }}
      >
        {status === "pending" ? t.signingOut : t.signOut}
      </Button>
    </>
  );
}
