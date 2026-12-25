import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // The addresses of the old site end in a slash. By default, each would first get a temporary redirect.
  return createRouter({ routeTree, trailingSlash: "preserve" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
