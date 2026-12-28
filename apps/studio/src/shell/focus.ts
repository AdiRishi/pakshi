import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

type Finds = (link: HTMLAnchorElement) => boolean;

/**
 * A screen reader goes on where the new page starts, and not on the link that opened it. Whoever goes
 * back, with the browser or with the link above the title, is on the row that they came from.
 */
export function useFocusOnNewPage() {
  const router = useRouter();
  useEffect(() => {
    /** The link that somebody left each page with, by the key of the page in the history. */
    const left = new Map<string | undefined, string>();
    // Safari doesn't focus a link that somebody presses, so the focus can't tell which one it was.
    let pressed: HTMLAnchorElement | undefined;
    let row: Finds | undefined;
    let stopWaiting: (() => void) | undefined;
    const onClick = ({ target }: MouseEvent) => {
      const link = target instanceof Element ? target.closest("a") : null;
      if (link) pressed = link.closest("main") ? link : undefined;
    };
    document.addEventListener("click", onClick, { capture: true });
    const stopBefore = router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
      stopWaiting?.();
      if (pressed) left.set(fromLocation?.state.__TSR_key, pressed.href);
      const opened = left.get(toLocation.state.__TSR_key);
      const record =
        pressed?.dataset["back"] !== undefined &&
        fromLocation &&
        new URL(fromLocation.publicHref, location.origin).pathname;
      row = opened
        ? ({ href }) => href === opened
        : record
          ? ({ pathname }) => pathname === record
          : undefined;
      pressed = undefined;
    });
    const stopAfter = router.subscribe("onRendered", ({ fromLocation, pathChanged }) => {
      const main = document.querySelector("main");
      if (!main || !fromLocation || !pathChanged) return;
      // Some pages put it in a field of theirs, such as the one for a scanner.
      if (main !== document.activeElement && main.contains(document.activeElement)) return;
      if (row && focusRow(main, row)) return;
      main.focus({ preventScroll: true });
      if (row) stopWaiting = waitForRow(main, row);
    });
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      stopBefore();
      stopAfter();
      stopWaiting?.();
    };
  }, [router]);
}

function focusRow(main: HTMLElement, finds: Finds) {
  const link = [...main.querySelectorAll("a")].find(finds);
  if (!link) return false;
  link.focus({ preventScroll: true });
  const { top, bottom } = link.getBoundingClientRect();
  if (top < 0 || bottom > innerHeight) link.scrollIntoView({ block: "center" });
  return true;
}

/** A list that loads again has its rows later. By then somebody may be doing something else. */
function waitForRow(main: HTMLElement, finds: Finds) {
  const ended = new AbortController();
  const stop = () => ended.abort();
  for (const doing of ["keydown", "pointerdown", "wheel"])
    addEventListener(doing, stop, { signal: ended.signal, capture: true, passive: true });
  const rows = new MutationObserver(() => {
    if (document.activeElement !== main || focusRow(main, finds)) stop();
  });
  ended.signal.addEventListener("abort", () => rows.disconnect());
  rows.observe(main, { childList: true, subtree: true });
  return stop;
}
