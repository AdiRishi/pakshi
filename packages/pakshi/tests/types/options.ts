import { field, money, query } from "pakshi";
import { expectTypeOf } from "vitest";

import { site } from "../blocks-site/site.ts";

const rooms = site.system.data.rooms;
await rooms.list({ limit: 10, where: { name: "Hall" } });
// @ts-expect-error A list without a limit fails even if the caller ignores the result.
await rooms.list();
declare const page: { limit?: number };
// @ts-expect-error A saved page must guarantee the limit too.
await rooms.list(page);

expectTypeOf(rooms).not.toHaveProperty("findOne");
expectTypeOf(field).not.toHaveProperty("email");

const unfiltered = { limit: 10, filter: { name: "Hall" } };
// @ts-expect-error Silently ignoring a saved filter would return other rooms.
await rooms.list(unfiltered);
const cached = { cache: true, run: () => rooms.list({ limit: 10 }) };
// @ts-expect-error A query cannot set its own cache policy.
query(cached);

const price = money(25, "GBP");
expectTypeOf(price).not.toHaveProperty("minor");
// @ts-expect-error A plain object lacks the checks provided by money().
money.add(price, { currency: "GBP", minorUnits: 10, text: "free" });
