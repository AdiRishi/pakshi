import type { AnyRouter } from "@tanstack/react-router";

import type { HeadAt } from "../calling/context.ts";
import { forgetActionForms } from "../form-page.browser.ts";
import { followLanguage } from "./follow-language.ts";
import { headOf, keepHeads } from "./heads-in-browser.ts";
import { fillHeads, pathOfPage } from "./heads.ts";
import { keepPage } from "./keep-page.ts";
import { onlyLanguages } from "./only-languages.ts";
import { keepSite, type SiteInPage } from "./site-in-browser.ts";
import { pageName } from "./visit.ts";

/** What the router of the server hands over to the one of the browser. */
export interface HandedOver {
  readonly pakshi?: {
    /** The app was there before Pakshi, and its routes for languages are its own. */
    readonly isApp: boolean;
    readonly counts: boolean;
    readonly site: SiteInPage;
    /** About the page that the server made, if it is the one of an entry. */
    readonly head: HeadAt | undefined;
  };
}

/** Stands around the site's `getRouter`, before TanStack Start takes over the page of the server. */
export const prepareRouter =
  <One extends AnyRouter>(getRouter: () => One | Promise<One>) =>
  async () => {
    const router = await getRouter();
    const { hydrate } = router.options;
    router.options.hydrate = async (data: HandedOver | undefined) => {
      if (data?.pakshi) {
        const { isApp, site, head } = data.pakshi;
        const { languages } = site;
        if (data.pakshi.counts) {
          router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
            if (!fromLocation || fromLocation.pathname === toLocation.pathname) return;
            try {
              const path = pathOfPage(router.state.matches);
              if (!path) return;
              const page = pageName(router, languages, path, headOf(path) !== undefined);
              if (page) navigator.sendBeacon("/pakshi/visit", page);
            } catch {
              // A browser can block beacons without blocking navigation.
            }
          });
        }
        keepSite(site);
        if (head) keepHeads([head]);
        if (!isApp && languages.length > 1) {
          onlyLanguages(router, languages);
          followLanguage(router, languages);
        }
      }
      await hydrate?.call(router.options, data);
    };
    fillHeads(router, headOf);
    router.subscribe("onBeforeNavigate", forgetActionForms);
    keepPage(router);
    return router;
  };
