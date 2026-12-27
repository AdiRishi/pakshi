import { expect, test } from "vitest";

import { isSafeLink } from "../../src/wire.ts";

test.each(["https://example.com", "/news", "/", "#part", "mailto:a@b.example", "tel:+44123"])(
  "accepts a rich text link to %j",
  (address) => expect(isSafeLink(address)).toBe(true),
);

// A browser opens another website for each that begins with a slash.
test.each([
  "javascript:alert(1)",
  "//evil.example",
  "/\\evil.example",
  "/\t/evil.example",
  "/\n/evil",
])("rejects a rich text link to %j", (address) => expect(isSafeLink(address)).toBe(false));
