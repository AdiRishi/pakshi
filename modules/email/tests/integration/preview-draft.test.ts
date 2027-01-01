import { expect, it } from "vitest";

import { asEditor, openSite } from "../site.ts";

it("previews an unsaved venue change in both formats without queuing a delivery", async () => {
  const site = await openSite();
  await site.changeLanguages(["en", "ar"]);
  const preview = await site.asStaff(
    "email.preview_draft",
    {
      language: "ar",
      subject: "  تدريب\r\n   السبت ",
      parts: [
        { heading: "تغيّر مكان التدريب" },
        { text: "استخدموا المدخل <ب>." },
        { button: { label: "عرض الخريطة", url: "https://maps.example/hall" } },
        { text: "تفتح الأبواب الساعة التاسعة." },
      ],
    },
    asEditor,
  );
  expect(preview.subject).toBe("تدريب السبت");
  expect(preview.html).toContain('lang="ar"');
  expect(preview.html).toContain('dir="rtl"');
  expect(preview.html).toMatch(/تغيّر مكان التدريب.*المدخل &lt;ب&gt;.*عرض الخريطة.*تفتح الأبواب/su);
  expect(preview.html).toContain('href="https://maps.example/hall"');
  expect(preview.html).toContain("Tom &amp; Asha");
  expect(preview.text).toContain(
    "تغيّر مكان التدريب\n\nاستخدموا المدخل <ب>.\n\nعرض الخريطة\nhttps://maps.example/hall\n\nتفتح الأبواب الساعة التاسعة.",
  );
  expect(preview.text).toContain("Tom & Asha's school\nhttps://site.example");
  expect(site.queue).toEqual([]);
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual([]);
});

const notice = { language: "en", subject: "Venue change", parts: [{ text: "Meet in Hall B." }] };

it("points to the unfinished part or field, even with other valid text", async () => {
  const site = await openSite();
  for (const [change, field] of [
    [{ language: "fr" }, "language"],
    [{ subject: " \r\n " }, "subject"],
    [{ parts: [] }, "parts"],
    [{ parts: [{ text: "Saturday" }, { heading: " " }] }, "parts.1"],
    [{ parts: [{ text: "Saturday" }, { text: "\n" }] }, "parts.1"],
    [{ parts: [{ button: { label: " ", url: "https://maps.example/" } }] }, "parts.0"],
    [{ parts: [{ button: { label: "Map", url: "/hall" } }] }, "parts.0"],
    [{ parts: [{ button: { label: "Map", url: "https://user@maps.example/" } }] }, "parts.0"],
  ] as const) {
    expect(await site.ask("email.preview_draft", { ...notice, ...change }, asEditor)).toMatchObject(
      {
        refused: { code: "invalid", fields: [field] },
      },
    );
  }
});

it("refuses recipients, HTML instructions and picture URLs in a staff draft", async () => {
  const site = await openSite();
  for (const change of [
    { to: "reader@home.example" },
    { parts: [{ text: "Doors open", html: "<b>Doors open</b>" }] },
    { parts: [{ picture: { url: "https://images.example/map.png", alt: "Map" } }] },
  ] as const) {
    expect(await site.ask("email.preview_draft", { ...notice, ...change }, asEditor)).toMatchObject(
      {
        refused: { code: "invalid" },
      },
    );
  }
});

it("bounds the number of parts and the draft bytes before trimming", async () => {
  const site = await openSite();
  for (const parts of [
    Array.from({ length: 101 }, () => ({ text: "One line" })),
    [{ text: "Saturday" + " ".repeat(100_000) }],
    [{ text: "é".repeat(50_000) }],
  ]) {
    expect(await site.ask("email.preview_draft", { ...notice, parts }, asEditor)).toMatchObject({
      refused: { code: "invalid" },
    });
  }
});
