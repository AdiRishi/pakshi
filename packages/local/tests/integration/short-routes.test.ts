import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CollectionDefinition, SiteDefinition } from "@repo/definition";
import { describeBuild } from "@repo/local";
import { expect, it } from "vitest";

import { school } from "./school.ts";

const pages = (name: string): CollectionDefinition => ({
  made: "content",
  path: `/$language/${name}/$slug`,
  fields: {
    title: { kind: "text" },
    parentId: { kind: "reference", to: name, optional: true },
    slug: { kind: "slug", from: "title", under: "parentId" },
  },
});

const definition: SiteDefinition = {
  ...school,
  collections: {
    guides: pages("guides"),
    lessons: pages("lessons"),
  },
};

it("stops a build that would hide nested guides and accepts the suggested route", async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), "pakshi-routes-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const output = join(root, "dist");
  const worker = join(output, "workers/default");
  await mkdir(join(worker, "bundle"), { recursive: true });
  await mkdir(join(worker, "assets"));
  await writeFile(
    join(worker, "bundle/index.js"),
    `export default { fetch: () => Response.json(${JSON.stringify(definition)}) }`,
  );
  await mkdir(join(root, "src"));
  const tree = join(root, "src/routeTree.gen.ts");
  const build = () => describeBuild(root, output, () => {});

  await writeFile(
    tree,
    `export interface FileRoutesByFullPath {
  '/': typeof IndexRoute
  '/$lang/guides/$slug': typeof LangGuidesSlugRoute
  '/$lang/news/$slug': typeof LangNewsSlugRoute
}`,
  );
  const short = build();
  await expect(short).rejects.toThrow("/$lang/guides/$slug");
  await expect(short).rejects.toThrow(/\/\$lang\/guides\/\$(?!\w)/u);

  await writeFile(
    tree,
    `export interface FileRoutesByFullPath {
  '/': typeof IndexRoute
  '/$lang/guides/$': typeof LangGuidesSplatRoute
  '/$lang/news/$slug': typeof LangNewsSlugRoute
}`,
  );
  await build();
  expect(JSON.parse(await readFile(join(output, "definition.json"), "utf8"))).toMatchObject({
    collections: { guides: { path: "/$language/guides/$slug" } },
  });
});
