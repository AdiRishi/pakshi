import type { QueryClient } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";

export const receiversQuery = ask("receivers.list", {});
export type Receiver = Answer<"receivers.list">[number];
export const messagesQuery = (name: string, cursor: string | null, failedOnly: boolean) =>
  ask("receivers.messages", { name, cursor, failedOnly });
export type Message = Answer<"receivers.messages">["items"][number];

/** Something didn't arrive, and somebody has to look. */
export const isFailing = ({ isOff, failed }: Receiver) => isOff || failed > 0;

export const refreshReceivers = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey: [name] }) =>
      ["receivers.", "attention."].some((group) => String(name).startsWith(group)),
  });
