import { query } from "pakshi";

import { findDays } from "../server/referrals";
import { findShortages } from "../server/stock";
import { site } from "../site";

export const openHome = query(async () => {
  const [info, shortages, { collections }] = await Promise.all([
    site.data.info.get(),
    findShortages(),
    findDays(),
  ]);
  return {
    info,
    today: site.today(),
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
