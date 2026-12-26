import { createRoute } from "@tanstack/react-router";
import { CornerDownRight } from "lucide-react";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import type { Site } from "../shell/site.ts";

/** Only a page with an address can be somewhere else than before. */
const hasPages = ({ collections }: Site) =>
  collections.some(({ made, path }) => (made === "content" || made === "single") && path !== null);

export const oldAddressesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/old-addresses",
  validateSearch: readAddress,
  component: lazyPage(() => import("./page.tsx"), "OldAddressesPage"),
  staticData: {
    isHere: ({ site }) => hasPages(site),
    menu: ({ names }) => [
      {
        part: "website",
        page: "oldAddresses",
        label: names.oldAddresses,
        icon: CornerDownRight,
        link: { to: "/old-addresses" },
      },
    ],
  },
});
