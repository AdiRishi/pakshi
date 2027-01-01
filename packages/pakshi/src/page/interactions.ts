import type { AnyRouter } from "@tanstack/react-router";

import { headOf } from "./heads-in-browser.ts";
import { pathOfPage } from "./heads.ts";
import { pageName } from "./visit.ts";

const buttons =
  'button, input[type="button"], input[type="submit"], input[type="reset"], input[type="image"], [role="button"]';
const links = 'a[href], [role="link"]';
const controls = buttons + ", " + links;

function record(body: string) {
  void fetch("/pakshi/visit", {
    method: "POST",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body,
  }).catch(() => undefined);
}

let listening: AbortController | undefined;

export function followInteractions(
  router: AnyRouter,
  languages: readonly string[],
  targets: readonly string[],
) {
  listening?.abort();
  listening = new AbortController();
  const page = () => {
    try {
      const path = pathOfPage(router.state.matches);
      return path && pageName(router, languages, path, headOf(path) !== undefined);
    } catch {
      // A malformed escape in an address must not interrupt navigation.
      return undefined;
    }
  };
  router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
    if (!fromLocation || fromLocation.pathname === toLocation.pathname) return;
    const name = page();
    if (name) record(name);
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const control = event.target.closest(controls);
      if (!control || control.closest("[contenteditable], [data-pakshi-private]")) return;
      const name = page();
      if (!name) return;
      const button = control.matches(buttons);
      const label = control.getAttribute("data-pakshi-target");
      const position = Array.from(document.querySelectorAll(button ? buttons : links)).indexOf(
        control,
      );
      const target = label && targets.includes(label) ? label : "#" + (position + 1);
      record(JSON.stringify({ kind: button ? "button.click" : "link.click", page: name, target }));
    },
    { capture: true, signal: listening.signal },
  );
}
