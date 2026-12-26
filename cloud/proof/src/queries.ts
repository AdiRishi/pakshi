import { query } from "pakshi";

import { site } from "./site";

export const openHome = query(async () => {
  if (__EDITION__ === "broken") throw new Error("This edition is broken.");
  return { bookings: await site.system.data.bookings.count() };
});
