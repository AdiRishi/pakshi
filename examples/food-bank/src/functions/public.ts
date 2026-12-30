import { query } from "pakshi";

import { openingDays } from "../server/referrals";
import { findShortages } from "../server/stock";
import { site } from "../site";

export const openHome = query(async () => {
  const [info, shortages] = await Promise.all([site.data.info.get(), findShortages()]);
  return {
    info,
    today: site.today(),
    nextOpen: openingDays(info).collections[0] ?? null,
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
