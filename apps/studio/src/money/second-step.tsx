import { FormDialog, useForm } from "@repo/ui";
import { useState, type ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { ConnectAuthenticator } from "../me/authenticator.tsx";
import { useHasSecondStep } from "../shell/me.ts";
import { words } from "./words.ts";

interface SecondStepProps {
  onClose: () => void;
  children: ReactNode;
}

/**
 * Shows a dialog that gives money back or corrects an invoice to whoever has an authenticator app, because it asks for a code
 * from it. Everybody else connects one first, on the same page, and then gets to it.
 */
export function SecondStep({ onClose, children }: SecondStepProps) {
  const text = useWords(words);
  const hasSecondStep = useHasSecondStep();
  const [isConnecting, setIsConnecting] = useState(false);
  const form = useForm({ saved: {}, save: async () => setIsConnecting(true) });

  // It has recovery codes to show after the app is connected, so it says itself when it is done.
  if (isConnecting) return <ConnectAuthenticator onClose={() => setIsConnecting(false)} />;
  if (hasSecondStep) return children;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.stepTitle}
      description={text.stepWhy}
      submit={text.stepAction}
    >
      {null}
    </FormDialog>
  );
}
