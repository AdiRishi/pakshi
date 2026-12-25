import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { openOrder } from "../shop";

export const Route = createFileRoute("/order")({
  validateSearch: z.object({ order: z.string() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openOrder({ data: deps }),
  component: () => <h1>Thank you. Your order is number {Route.useLoaderData().number}.</h1>,
});
