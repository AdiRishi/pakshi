import { createRoute } from "@tanstack/react-router";
import { CornerDownRight } from "lucide-react";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const oldAddressesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/old-addresses",
  validateSearch: readAddress,
  component: lazyPage(() => import("./page.tsx"), "OldAddressesPage"),
  staticData: {
    isHere: ({ opens }) => opens("oldAddresses"),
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
