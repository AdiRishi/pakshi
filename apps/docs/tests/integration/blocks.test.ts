/// <reference types="@cloudflare/workers-types" />
import { expect, it } from "vitest";

import { local } from "../local";

import css from "../../src/styles.css?url";

it("links the site stylesheet and puts the club navigation above the home page", async () => {
  const reader = await local.visitor();
  const page = await reader.fetch("/");
  expect(page.status).toBe(200);
  const styles: string[] = [];
  const navigation: string[] = [];
  let brand = "";
  const layout = new HTMLRewriter()
    .on('head link[rel="stylesheet"]', {
      element(link) {
        styles.push(link.getAttribute("href") ?? "");
      },
    })
    .on('header a[href="/"]', {
      text(chunk) {
        brand += chunk.text;
      },
    })
    .on('header a[href="mailto:crew@club.example"]', {
      element() {
        navigation.push("contact");
      },
    })
    .on("header", {
      element(header) {
        header.onEndTag(() => {
          navigation.push("end of header");
        });
      },
    })
    .on("main", {
      element() {
        navigation.push("main");
      },
    });
  await layout.transform(page).text();
  expect(styles).toContain(css);
  expect(brand.trim()).toBe("Harbour Club");
  expect(navigation).toEqual(["contact", "end of header", "main"]);
});
