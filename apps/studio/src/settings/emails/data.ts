import type { QueryClient } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";

export const emailsQuery = ask("email.list", {});
export const emailQuery = (id: string) => ask("email.open", { id });
export const logoQuery = ask("email.logo", {});
export type OpenedEmail = Answer<"email.open">;

export const refreshEmails = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey: [name] }) => String(name).startsWith("email."),
  });

export const emailStandingQuery = ask("email.standing", {});
