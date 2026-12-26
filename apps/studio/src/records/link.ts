import type { LinkProps } from "@tanstack/react-router";

import type { Collection } from "../shell/site.ts";

/** The page of a record or an entry. An answer of a form stands beside the table of its form. */
export function linkToRecord(
  { name, made }: Pick<Collection, "name" | "made">,
  id: string,
): LinkProps {
  const collection = name;
  switch (made) {
    case "form":
      return {
        to: "/records/$collection",
        params: { collection },
        search: { list: "all", open: id },
      };
    case "single":
      return { to: "/content/$collection", params: { collection } };
    case "content":
      return { to: "/content/$collection/$id", params: { collection, id } };
    case "records":
      return { to: "/records/$collection/$id", params: { collection, id } };
  }
}
