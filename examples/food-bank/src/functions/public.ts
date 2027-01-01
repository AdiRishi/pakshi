import { query } from "pakshi";

import { openingDays } from "../server/referrals";
import { findShortages } from "../server/stock";
import { site } from "../site";

export const openHome = query(async () => {
  const [info, shortages] = await Promise.all([site.data.info.get(), findShortages()]);
  const { today, collections } = openingDays(info);
  return {
    info,
    today,
    nextOpen: collections[0] ?? null,
    needs: shortages.map(({ id, name, container, picture, here, wanted }) => ({
      id,
      name,
      container,
      picture,
      here,
      wanted,
    })),
  };
});

export const openInfo = query(() => site.data.info.get());
