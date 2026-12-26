import { trimPathRight, useMatch, useRouter } from "@tanstack/react-router";

export function useWhileHere() {
  const router = useRouter();
  const path = useMatch({ strict: false, select: (match) => trimPathRight(match.pathname) });
  return (go: () => Promise<void> | void) => {
    // A pending search must not take someone back after they leave the list.
    if (trimPathRight(router.latestLocation.pathname) !== path) return;
    go()?.catch(reportError);
  };
}
