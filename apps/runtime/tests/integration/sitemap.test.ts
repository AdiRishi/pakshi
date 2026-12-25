import type { FieldDefinition } from "@repo/definition";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const title: FieldDefinition = { kind: "text", translated: true };
const slug: FieldDefinition = { kind: "slug", from: "title", translated: true };
const many = 5000;

it("lists every published page once, in as many files as it takes", async () => {
  await openSite(
    siteOf({
      languages: ["en", "fr"],
      collections: {
        news: { made: "content", path: "/$language/news/$slug", fields: { title, slug } },
        towns: { made: "content", path: "/$language/towns/$slug", fields: { title, slug } },
        notes: { made: "content", fields: { title } },
      },
    }),
  );
  const studio = await openAsOwner();
  const write = async (id: string, text: string, language: string, revision: string | null) =>
    studio.call("content.save_draft", {
      collection: "news",
      id,
      language,
      values: { title: text },
      seo: null,
      revision,
    });
  const { revision: first } = await write("storm", "Rain & wind", "en", null);
  const { revision } = await write("storm", "Élan", "fr", first);
  await studio.call("content.publish", {
    collection: "news",
    id: "storm",
    languages: ["en", "fr"],
    revision,
  });
  await write("secret", "Not yet", "en", null);

  const read = async (path: string) => (await onSite(path)).text();
  const locations = (xml: string) => [...xml.matchAll(/<loc>(.+?)<\/loc>/gu)].map(([, at]) => at);
  const small = await read("/sitemap.xml");
  expect(locations(small)).toEqual([
    "https://site.example/en/news/rain-wind",
    "https://site.example/fr/news/elan",
  ]);
  expect(small).toContain('hreflang="fr"');

  await env.DB.prepare(
    `INSERT INTO content_towns (id, language, published_at)
      WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many})
      SELECT 'town-' || i, 'en', 0 FROM n`,
  ).run();
  const files = locations(await read("/sitemap.xml"));
  expect(files).toEqual([1, 2].map((file) => `https://site.example/sitemap.xml?file=${file}`));
  const all = await Promise.all(
    files.map(async (file = "") => locations(await read(file.replace("https://site.example", "")))),
  );
  expect(new Set(all.flat()).size).toBe(many + 2);
  expect(all.flat()).toHaveLength(many + 2);
});
