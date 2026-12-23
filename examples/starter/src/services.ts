import { createServerFn } from "@tanstack/react-start";

export const listServices = createServerFn().handler(async ({ context }) => {
  const { items } = await context.site.content.services.list({
    orderBy: { price: "asc" },
    limit: 100,
  });
  return items;
});
