import type { Session } from "@pakshi/staff";
import { createContext, use } from "react";

const SessionContext = createContext<Session | undefined>(undefined);

export const SessionProvider = SessionContext;

export function useSession() {
  const session = use(SessionContext);
  if (!session) throw new Error("This screen needs a signed-in member.");
  return session;
}
