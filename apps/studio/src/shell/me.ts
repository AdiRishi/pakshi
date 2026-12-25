import type { Permission } from "@repo/definition";
import { createContext, use, useCallback } from "react";

import type { Me } from "../api.ts";

const Member = createContext<Me | undefined>(undefined);
export const MeProvider = Member.Provider;

/** Whether an operation that asks for a code can go on. Otherwise they connect an app first. */
export function useHasSecondStep() {
  const { hasAuthenticator, isDeveloper } = useMe();
  return hasAuthenticator || isDeveloper;
}

/** Tells whether they may do something. The Runtime checks it again. */
export function useCan() {
  const { permissions } = useMe();
  return useCallback((one: Permission) => permissions.includes(one), [permissions]);
}

/** Whoever is signed in. */
export function useMe() {
  const me = use(Member);
  if (!me) throw new Error("Only pages inside the shell know who is signed in.");
  return me;
}
