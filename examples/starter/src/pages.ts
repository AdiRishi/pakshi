import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

export const openHome = createServerFn().handler(async () => ({
  today: site.today(),
  url: site.url("/"),
}));
export const greet = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string() }))
  .handler(async ({ data }) => `Hello ${data.name}, ${site.today()}`);
