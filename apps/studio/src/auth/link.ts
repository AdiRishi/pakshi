export type AuthLink = { kind: "invite"; token: string } | { kind: "reset"; token: string };

/** Removes private links from the address bar and history before Studio starts routing. */
export function takeAuthLink(): AuthLink | undefined {
  for (const kind of ["invite", "reset"] as const) {
    if (!location.hash.startsWith(`#${kind}=`)) continue;
    const token = new URLSearchParams(location.hash.slice(1)).get(kind) ?? "";
    history.replaceState(null, "", location.pathname + location.search);
    return { kind, token };
  }
}
