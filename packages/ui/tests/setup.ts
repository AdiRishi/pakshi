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
Object.assign(document, { elementFromPoint: () => null, elementsFromPoint: () => [] });
Object.assign(globalThis, {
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

afterEach(cleanup);
