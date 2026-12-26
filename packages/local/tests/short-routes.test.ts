import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CollectionDefinition } from "@repo/definition";
import { expect, it } from "vitest";

import { findShortRoutes } from "../src/short-routes.ts";

const pages: CollectionDefinition = {
  made: "content",
  path: "/$language/guides/$slug",
  fields: {
    title: { kind: "text" },
    parentId: { kind: "reference", to: "guides", optional: true },
    slug: { kind: "slug", from: "title", under: "parentId" },
  },
};

it("names a route that would lose the pages below others", async () => {
  const root = await mkdtemp(join(tmpdir(), "pakshi-routes-"));
  await mkdir(join(root, "src"));
  const find = async (...routes: readonly string[]) => {
    const lines = routes.map((route) => `  '${route}': typeof Route\n`).join("");
    await writeFile(join(root, "src/routeTree.gen.ts"), `export interface Routes {\n${lines}}\n`);
    return findShortRoutes(root, { collections: { guides: pages } });
  };
  expect(await find("/", "/$lang/guides/$slug", "/$lang/news/$slug")).toEqual([
    expect.stringContaining("so that the route is /$lang/guides/$,"),
  ]);
  expect(await find("/", "/$lang/guides/$")).toEqual([]);
  expect(await find("/")).toEqual([]);
  await rm(root, { recursive: true });
});
