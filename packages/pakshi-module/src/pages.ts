import type { Call } from "@repo/module/added";
import { pageRoutes as routes, type PageRoute as Route } from "@repo/pages";

/**
 * Pages of a module, in the look of the site and without a file in it. The path of each begins with
 * `/pakshi/modules/` and the ID of the module.
 */
export {
  button,
  form,
  goOn,
  hidden,
  html,
  notice,
  type Page,
  show,
  textIn,
  type Visit,
} from "@repo/pages";

export type PageRoute<Services> = Route<Services, Call>;
export const pageRoutes = <Services>(pages: readonly PageRoute<Services>[]) =>
  routes<Services, Call>(pages);
