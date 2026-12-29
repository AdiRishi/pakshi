import { setTimeout } from "node:timers/promises";

import { toast } from "@repo/ui";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

declare global {
  var __UI_SDK_STRICT__: boolean | undefined;
}
// A warning of ui-sdk fails a test.
globalThis.__UI_SDK_STRICT__ = true;

// What ui-sdk asks of a browser and jsdom doesn't have.
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
Object.assign(Element.prototype, {
  getAnimations: () => [],
  scrollIntoView() {},
  checkVisibility: () => true,
  getClientRects: () => [],
});
// jsdom lays nothing out, so everything is as wide as a page.
Object.defineProperty(HTMLElement.prototype, "clientWidth", {
  get: () => 1200,
  configurable: true,
});
Object.assign(document, { elementFromPoint: () => null, elementsFromPoint: () => [] });
Object.assign(globalThis, {
  scrollTo() {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "[popover] { display: block !important }",
  }),
);

afterEach(async () => {
  toast.dismiss();
  cleanup();
  // Closing a dialog schedules focus checks that still need the jsdom document.
  await setTimeout(0);
});
