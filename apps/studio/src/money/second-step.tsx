import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { FormDialog } from "../components/dialog.tsx";
import { ConnectAuthenticator } from "../me/authenticator.tsx";
import { useHasSecondStep } from "../shell/me.ts";

/**
 * Shows a dialog that gives money back to whoever has an authenticator app, because it asks for a code
 * from it. Everybody else connects one first, on the same page, and then gets to it.
 */
export function SecondStep({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const hasSecondStep = useHasSecondStep();
  const [isConnecting, setIsConnecting] = useState(false);

  // It has recovery codes to show after the app is connected, so it says itself when it is done.
  if (isConnecting) return <ConnectAuthenticator onClose={() => setIsConnecting(false)} />;
  if (hasSecondStep) return children;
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
