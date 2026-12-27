import { Empty, Loading, Page, useUi } from "@repo/ui";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, meQuery } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useMany } from "../many/provider.tsx";
import { lookAsOneself } from "./looked-at.ts";
import { words } from "./words.ts";

export async function leaveStudio(client: QueryClient) {
  lookAsOneself();
  await api.call("staff.sign_out", {});
  // The next person must find nothing of this one, not even in memory.
  client.clear();
  client.setQueryData(meQuery.queryKey, null);
  // Back would open the page that signs out, and end the next session.
  location.replace("/studio/");
}

/**
 * Signs somebody out. It is a page, so that whoever comes from another one is asked about what they
 * haven't saved there before anything happens.
 */
export function SignOut() {
  const client = useQueryClient();
  const { explain } = useUi();
  const { signOut, stillSignedIn, stillRunning, stillRunningWhy } = useWords(words);
  const { works } = useMany();
  const [asks, setAsks] = useState(() => works.some(({ standing }) => standing.kind === "running"));
  const { mutate: leave, error } = useMutation({
    mutationFn: () => leaveStudio(client),
  });
  useEffect(() => {
    if (!asks) leave();
  }, [asks, leave]);
  return (
    <Page title={signOut}>
      {asks ? (
        <Empty title={stillRunning} action={{ label: signOut, onAction: () => setAsks(false) }}>
          {stillRunningWhy}
        </Empty>
      ) : error ? (
        <Empty title={stillSignedIn} action={{ label: signOut, onAction: () => leave() }}>
          {explain(error)}
        </Empty>
      ) : (
        <Loading lines={1} />
      )}
    </Page>
  );
}
