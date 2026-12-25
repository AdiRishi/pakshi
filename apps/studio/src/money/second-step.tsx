import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { meQuery } from "../api.ts";
import { Dialog, FormDialog } from "../components/dialog.tsx";
import { ConnectAuthenticator } from "../me/authenticator.tsx";
import { useMe } from "../shell/me.ts";
import { Credentials } from "../sign-in/credentials.tsx";

/**
 * Shows a dialog that gives money back to whoever has signed in with a code. Everybody else does that
 * first, on the same page, and then gets to it.
 */
export function SecondStep({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { hasAuthenticator, passedSecondStep, email } = useMe();
  const [isConnecting, setIsConnecting] = useState(false);

  // It has recovery codes to show after the app is connected, so it says itself when it is done.
  if (isConnecting) return <ConnectAuthenticator onClose={() => setIsConnecting(false)} />;
  if (passedSecondStep) return children;
  if (hasAuthenticator)
    return (
      <Dialog
        open
        modal="form"
        title={t("refund.stepTitle")}
        description={t("refund.stepSignIn")}
        onClose={onClose}
      >
        <Credentials
          email={email}
          onSignedIn={() => client.invalidateQueries({ queryKey: meQuery.queryKey })}
        />
      </Dialog>
    );
  return (
    <FormDialog
      title={t("refund.stepTitle")}
      description={t("refund.stepHelp")}
      action={t("refund.stepAction")}
      pending={false}
      onClose={onClose}
      onSubmit={() => setIsConnecting(true)}
    />
  );
}
