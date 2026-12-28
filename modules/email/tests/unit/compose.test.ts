import { expect, it } from "vitest";

import { cut } from "../../src/cut.ts";
import { composeEmail } from "../../src/writing/compose.tsx";
import { lookOf } from "../../src/writing/look.ts";

const sender = {
  name: "Tom & Asha's school",
  address: "https://site.example",
  logo: null,
  look: lookOf({ pages: {} }),
};

it("keeps descriptions, links and totals readable in text and escaped in HTML", async () => {
  const picture = { alt: 'A "blue" <door>', url: "https://site.example/door.jpg?a=1&b=2" };
  const button = { label: "Go <inside>", url: "https://site.example/room?a=1&b=2" };
  const { text, html } = await composeEmail(
    {
      subject: "Your receipt",
      language: "en",
      look: "site",
      parts: [
        { heading: "Tom & Asha" },
        { text: "<b>Hello</b>" },
        { picture },
        { button },
        { table: [["Kit", "£12.00"]], total: ["Total", "£12.00"] },
      ],
    },
    sender,
  );
  expect(text).toContain('A "blue" <door>\nhttps://site.example/door.jpg?a=1&b=2');
  expect(text).toContain("Go <inside>\nhttps://site.example/room?a=1&b=2");
  expect(text).toContain("Kit: £12.00\nTotal: £12.00");
  expect(html).toContain("Tom &amp; Asha");
  expect(html).toContain("&lt;b&gt;Hello&lt;/b&gt;");
  expect(html).toContain('alt="A &quot;blue&quot; &lt;door&gt;"');
  expect(html).toContain('src="https://site.example/door.jpg?a=1&amp;b=2"');
  expect(html).toContain('href="https://site.example/room?a=1&amp;b=2"');
  expect(html).toContain("Go &lt;inside&gt;");
  expect(html).toContain("£12.00");
});

it("leaves visitor-supplied addresses as text throughout the email", async () => {
  const bait = "https://site.example/sign-out";
  const { html } = await composeEmail(
    {
      subject: bait,
      language: "en",
      look: "site",
      parts: [
        { heading: `Hello ${bait}` },
        { text: `Hello ${bait}, your order is ready.` },
        { small: bait },
        { code: bait },
        { things: [{ title: bait, detail: bait }] },
        { table: [[bait, bait]], total: [bait, bait] },
        { facts: [[bait, bait]] },
      ],
    },
    sender,
  );
  expect(html).not.toContain(`href="${bait}"`);
  expect(html).toContain(`Hello ${bait}, your order`);
});

it("shortens a subject without splitting a surrogate pair", () => {
  expect(cut("Hello 🙂🙂", 8)).toBe("Hello …");
});
