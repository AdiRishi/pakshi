import { expect, it } from "vitest";

import { completeHref, RichText } from "../../../src/content/document.ts";

it.each([
  ["example.com/map", "https://example.com/map"],
  ["https://example.com", "https://example.com"],
  ["hello@example.com", "mailto:hello@example.com"],
  ["/walks/harbour", "/walks/harbour"],
])("turns the address %s into a link a browser can follow", (typed, href) => {
  expect(completeHref(typed)).toBe(href);
});

it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "//evil.example", ""])(
  "refuses the unsafe address %s",
  (typed) => {
    expect(completeHref(typed)).toBeUndefined();
  },
);

it("keeps only the link address the site may render", () => {
  const document = RichText.parse({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "map",
            marks: [
              { type: "link", attrs: { href: "/map", target: "_blank", class: null, rel: null } },
            ],
          },
        ],
      },
    ],
  });
  expect(document.content).toEqual([
    {
      type: "paragraph",
      content: [{ type: "text", text: "map", marks: [{ type: "link", attrs: { href: "/map" } }] }],
    },
  ]);
});
