import { createServerFn } from "@tanstack/react-start";

import { findDays } from "../server/referrals";
import { findShortages } from "../server/stock";
import { site } from "../site";

export const openHome = createServerFn().handler(async () => {
  const [info, shortages, { collections }] = await Promise.all([
    site.data.info.get(),
    findShortages(),
    findDays(),
  ]);
  return {
    info,
    today: site.today(),
    nextOpen: collections[0] ?? null,
    needs: shortages.map(({ id, name, container, here, wanted }) => ({
      id,
      name,
      container,
      full: here / wanted,
    })),
  };
});

export const openInfo = createServerFn().handler(() => site.data.info.get());
