import { createServerFn } from "@tanstack/react-start";

export const listServices = createServerFn().handler(({ context }) =>
  Array.fromAsync(context.site.content.services.all({ orderBy: { price: "asc" } })),
);
