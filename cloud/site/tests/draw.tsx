import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import type { TestVisitor } from "pakshi/testing";
import { renderToStaticMarkup } from "react-dom/server";

import { getRouter } from "../src/router";

/** What somebody has in front of them at an address, with its real loaders and records. */
export async function draw(visitor: TestVisitor, address: string) {
  const page = await visitor.run(async () => {
    const router = getRouter();
    // Only a browser draws these pages otherwise.
    router.routesById["/_app"].options.ssr = true;
    router.update({ history: createMemoryHistory({ initialEntries: [address] }) });
    await router.load();
    return renderToStaticMarkup(<RouterProvider router={router} />);
  });
  const html = /<main[\s\S]*<\/main>/u.exec(page)?.[0] ?? "";
  return { html, text: html.replaceAll(/<[^>]+>/gu, " ").replaceAll(/\s+/gu, " ") };
}
