import { ask, type Answer } from "../../api.ts";

export const waysQuery = ask("ways_to_pay.get", {});
/** What each company can do for the site. Whether it works now is in `providersQuery`. */
export const methodsQuery = ask("money.methods", {});
export type Method = Answer<"money.methods">[number];
