import { createServerFn } from "@tanstack/react-start";

import { site } from "./site";

export const openHome = createServerFn().handler(async () => ({
  today: site.today(),
  address: site.url("/"),
}));
