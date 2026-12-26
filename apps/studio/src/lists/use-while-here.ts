import { useRouter } from "@tanstack/react-router";

/**
 * Lets a list change its address, unless somebody has opened something meanwhile. A search asks a
 * moment after the last letter, and would bring them back to the list.
 */
export function useWhileHere() {
  const router = useRouter();
  return (go: () => Promise<void>) => {
    if (router.latestLocation.pathname !== router.state.resolvedLocation?.pathname) return;
    go().catch(reportError);
  };
}
