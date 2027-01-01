import type { AnyRouter } from "@tanstack/react-router";

import type { HeadAt } from "../calling/context.ts";
import { forgetForms } from "../form-page.browser.ts";
import { followLanguage } from "./follow-language.ts";
import { headOf, keepHeads } from "./heads-in-browser.ts";
import { fillHeads } from "./heads.ts";
import { followInteractions } from "./interactions.ts";
import { keepPage } from "./keep-page.ts";
import { onlyLanguages } from "./only-languages.ts";
import { keepSite, type SiteInPage } from "./site-in-browser.ts";

/** What the router of the server hands over to the one of the browser. */
export interface HandedOver {
  readonly pakshi?: {
    /** The app was there before Pakshi, and its routes for languages are its own. */
    readonly isApp: boolean;
    readonly counts: boolean;
    readonly targets: readonly string[];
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
        if (data.pakshi.counts) followInteractions(router, languages, data.pakshi.targets);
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
    router.subscribe("onBeforeNavigate", forgetForms);
    keepPage(router);
    return router;
  };
