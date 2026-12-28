import { Facts, Page, TextLink, useUi } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { Anchor } from "../components/anchor.tsx";
import { timeZoneName } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { usePageContext } from "../shell/menu.tsx";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { useCountryName } from "../shop/countries.ts";
import { useBackToSettings } from "./back.tsx";
import { words } from "./words.ts";

/** What the code of the site says. */
export function WebsiteSettings() {
  const text = useWords(words);
  const { language } = useUi();
  const clock = useClock();
  const { name, address, languages, shop, tax } = useSite();
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2 });
  const languageName = useSiteLanguageName();
  const { opens } = usePageContext();
  const countryName = useCountryName();
  const list = (names: readonly string[]) => new Intl.ListFormat(language).format(names);
  return (
    <Page title={text.pages.website} back={useBackToSettings()}>
      <div className="grid max-w-2xl gap-4">
        <div className="ui-panel">
          <Facts
            items={[
              [text.name, name],
              [
                text.address,
                <TextLink key="address" link={<Anchor href={address} target="_blank" />}>
                  {address}
                </TextLink>,
              ],
              [
                text.languages,
                languages.length > 1 && opens("translations") ? (
                  <TextLink key="languages" link={<Link to="/settings/languages" />}>
                    {list(languages.map(languageName))}
                  </TextLink>
                ) : (
                  list(languages.map(languageName))
                ),
              ],
              [text.clock, timeZoneName(clock)],
              [text.tax, tax && text.taxIs(tax.name, percent.format(tax.percent / 100))],
              [text.currency, shop?.currency],
              [text.delivers, shop && list(shop.deliverTo.map(countryName))],
            ]}
          />
        </div>
        <p className="text-muted-foreground text-pretty">{text.websiteWhy}</p>
      </div>
    </Page>
  );
}
