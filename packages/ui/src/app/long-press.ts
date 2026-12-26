const wait = 400;
/** As far as a finger may shake while it stays. */
const shake = 8;
const listen = () => {};

/**
 * Lets a finger carry something only after it has stayed on it, because one that moves at once
 * scrolls the page. A mouse carries at once. Return `bind` from the slot's `bind`.
 */
export const longPress = {
  /** A browser only asks before it scrolls if somebody listened before the finger came down. */
  bind(el: HTMLElement) {
    el.addEventListener("touchmove", listen, { passive: false });
    return () => el.removeEventListener("touchmove", listen);
  },
  press(event: PointerEvent, el: HTMLElement, begin: () => void) {
    if (event.pointerType !== "touch") {
      begin();
      return;
    }
    const over = new AbortController();
    const { signal } = over;
    let isHeld = false;
    const timer = setTimeout(() => {
      isHeld = true;
      el.setAttribute("data-held", "");
      begin();
    }, wait);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      el.removeAttribute("data-held");
    });
    // The browser would scroll, or open the menu of a link. The finger stays with this element, also
    // when what it carries is drawn in another place.
    const stay = (its: Event) => {
      if (isHeld) its.preventDefault();
    };
    el.addEventListener("touchmove", stay, { signal, passive: false });
    el.addEventListener("contextmenu", stay, { signal });
    const page = el.ownerDocument;
    const follow = ({ clientX, clientY }: PointerEvent) => {
      const way = Math.hypot(clientX - event.clientX, clientY - event.clientY);
      if (way > shake && !isHeld) over.abort();
    };
    page.addEventListener("pointermove", follow, { signal });
    for (const end of ["pointerup", "pointercancel"] as const)
      page.addEventListener(end, () => over.abort(), { signal });
  },
};
