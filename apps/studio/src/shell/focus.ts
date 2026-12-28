import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * A screen reader goes on where the new page starts, and not on the link that opened it. With Back,
 * somebody is on that link again, such as the order that they looked at.
 */
export function useFocusOnNewPage() {
  const router = useRouter();
  useEffect(() => {
    /** The link that somebody left each page with, by the key of the page in the history. */
    const left = new Map<string | undefined, string>();
    const stopBefore = router.subscribe("onBeforeNavigate", ({ fromLocation }) => {
      const link = document.activeElement?.closest("main a[href]")?.getAttribute("href");
      if (link) left.set(fromLocation?.state.__TSR_key, link);
    });
    const stopAfter = router.subscribe("onRendered", (event) => {
      if (!event.fromLocation || !event.pathChanged) return;
      const main = document.querySelector("main");
      // Some pages put it in a field of theirs, such as the one for a scanner.
      if (main !== document.activeElement && main?.contains(document.activeElement)) return;
      const link = left.get(event.toLocation.state.__TSR_key);
      const opened = link && main?.querySelector<HTMLElement>(`a[href="${CSS.escape(link)}"]`);
      (opened || main)?.focus({ preventScroll: true });
    });
    return () => {
      stopBefore();
      stopAfter();
    };
  }, [router]);
}
