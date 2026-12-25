import { createContext, use } from "react";

import type { Me } from "../api.ts";

const Member = createContext<Me | undefined>(undefined);
export const MeProvider = Member.Provider;

/** Whoever is signed in. */
export function useMe() {
  const me = use(Member);
  if (!me) throw new Error("Only pages inside the shell know who is signed in.");
  return me;
}
