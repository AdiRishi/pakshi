import { Button, Dialog } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { leaveStudio } from "../shell/sign-out.tsx";
import { words as ofShell } from "../shell/words.ts";
import { ConnectAuthenticator } from "./authenticator.tsx";
import { words } from "./words.ts";

/** Asks for an authenticator app before anything else, on a team that has to use one. */
export function ConnectFirst({ isNeeded }: { isNeeded: boolean }) {
  const text = useWords(words);
  const { signOut } = useWords(ofShell);
  const client = useQueryClient();
  // It goes on after the app is connected, because the recovery codes come last.
  const [isConnecting, setIsConnecting] = useState(false);
  if (isConnecting) return <ConnectAuthenticator onClose={() => setIsConnecting(false)} />;
  if (!isNeeded) return null;
  return (
    <Dialog
      isOpen
      canClose={false}
      onOpenChange={() => {}}
      title={text.teamUsesApp}
      description={text.teamUsesAppWhy}
    >
      <div className="flex flex-wrap justify-end gap-2">
        <Button label={signOut} onAction={() => leaveStudio(client)} />
        <Button variant="solid" label={text.setUp} onAction={() => setIsConnecting(true)} />
      </div>
    </Dialog>
  );
}
