import { Button, Dialog } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { meQuery } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { reloadAsOneself } from "../shell/looked-at.ts";
import { useMe } from "../shell/me.ts";
import { leaveStudio } from "../shell/sign-out.tsx";
import { words as ofShell } from "../shell/words.ts";
import { ConnectAuthenticator } from "./authenticator.tsx";
import { words } from "./words.ts";

/** Asks for an authenticator app before anything else, on a team that has to use one. */
export function ConnectFirst({ isNeeded }: { isNeeded: boolean }) {
  const text = useWords(words);
  const { signOut } = useWords(ofShell);
  const client = useQueryClient();
  const { isLooking } = useMe();
  // They can connect it in another window, and then this one goes on as well.
  useQuery({
    ...meQuery,
    enabled: isNeeded,
    refetchInterval: 5000,
    refetchOnWindowFocus: "always",
  });
  // It goes on after the app is connected, because the recovery codes come last.
  const [isConnecting, setIsConnecting] = useState(false);
  // Whoever looks with another role can only change something as themselves.
  const begin = () => (isLooking ? reloadAsOneself() : setIsConnecting(true));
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
        <Button variant="solid" label={text.setUp} onAction={begin} />
      </div>
    </Dialog>
  );
}
