import { createContext } from "react";

export type AuthLink = { kind: "invite"; token: string } | { kind: "reset"; token: string };

export interface LinkGuard {
  location(): { href: string; state: unknown };
  confirm(open: () => void): void;
}

export const AuthLinkGuard = createContext<Set<LinkGuard> | null>(null);

/** Removes private links from the address bar and history before Studio starts routing. */
export function takeAuthLink(previous?: { href: string; state: unknown }): AuthLink | undefined {
  for (const kind of ["invite", "reset"] as const) {
    if (!location.hash.startsWith(`#${kind}=`)) continue;
    const token = new URLSearchParams(location.hash.slice(1)).get(kind) ?? "";
    history.replaceState(
      previous?.state ?? null,
      "",
      previous?.href ?? location.pathname + location.search,
    );
    return { kind, token };
  }
}
