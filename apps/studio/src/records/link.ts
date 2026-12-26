import type { LinkProps } from "@tanstack/react-router";

import type { Collection } from "../shell/site.ts";

/** The page of a record, or the table of a form with the answer beside it. */
export const linkToRecord = (
  { name, made }: Pick<Collection, "name" | "made">,
  id: string,
): LinkProps =>
  made === "form"
    ? {
        to: "/records/$collection",
        params: { collection: name },
        search: { list: "all", open: id },
      }
    : { to: "/records/$collection/$id", params: { collection: name, id } };
