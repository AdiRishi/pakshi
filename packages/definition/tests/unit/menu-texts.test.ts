import { expect, it } from "vitest";

import { menuLabelFor } from "../../src/site/menu-texts.ts";

it("calls a menu entry what staff wrote in the first language before the title of its page", () => {
  const inFrench = (label: Readonly<Record<string, string>> | null) =>
    menuLabelFor({ label, title: "Nous rendre visite" }, "fr", "en");
  expect(inFrench({ en: "Visit", fr: "Venir" })).toBe("Venir");
  expect(inFrench({ en: "Visit" })).toBe("Visit");
  expect(inFrench({ hi: "आइए" })).toBe("Nous rendre visite");
  expect(inFrench(null)).toBe("Nous rendre visite");
});
