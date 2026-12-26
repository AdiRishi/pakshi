import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteDefinition } from "@repo/definition";

/** A path without the names in it. A `$` by itself takes the rest of an address. */
const shapeOf = (path: string) =>
  path
    .split("/")
    .map((part) => (part !== "$" && part.includes("$") ? "$name" : part))
    .join("/");

/**
 * Finds the routes that show a page and none that is below another one. The first such page would be a
 * 404 for visitors, long after the site was built, because staff put it there.
 */
export async function findShortRoutes(
  root: string,
  { collections }: Pick<SiteDefinition, "collections">,
) {
  // TanStack Start writes it. A site with its routes in code has none.
  const tree = await readFile(join(root, "src/routeTree.gen.ts"), "utf8").catch(() => "");
  const routes = [...tree.matchAll(/^ {2}'(\/[^']*)': typeof/gmu)].map(([, path = ""]) => path);
  const shapes = new Set(routes.map(shapeOf));
  return Object.entries(collections).flatMap(([name, { path, fields }]) => {
    const field = fields[path?.split("/$").at(-1) ?? ""];
    if (path === undefined || field?.kind !== "slug" || field.under === undefined) return [];
    const shape = shapeOf(path);
    const route = routes.find((one) => shapeOf(one) === shape);
    if (route === undefined || shapes.has(shape.replace(/\$name$/u, "$"))) return [];
    const long = route.replace(/[^/]+$/u, "$");
    return [
      `The route ${route} takes one part of an address, and the pages of ${name} can be below each other, as in "about/team". Rename its file, so that the route is ${long}, and read params._splat in place of the name.`,
    ];
  });
}
